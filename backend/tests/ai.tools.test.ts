/**
 * AI tool tests. No database, network or payment gateway is touched.
 *
 * Run from backend/:  npx jest --preset ts-jest
 *
 * The parity tests call the real cancelBooking() and createEnquiry(), so if a
 * business rule changes there and not in the AI tool, they fail.
 */
import { Hotel } from "../src/modules/hotel/models/hotel.model";
import { HotelBooking } from "../src/modules/hotel/models/hotelBooking.model";
import { Room } from "../src/modules/hotel/models/room.model";
import { Restaurant } from "../src/modules/restaurant/models/restaurant.model";
import { DiningArea } from "../src/modules/restaurant/models/diningArea.model";
import { cancelBooking } from "../src/modules/hotel/booking.service";
import { createEnquiry } from "../src/modules/hall/enquiry.service";
import * as hallService from "../src/modules/hall/hall.service";
import { Hall } from "../src/modules/hall/models/hall.model";
import * as contentService from "../src/modules/content/content.service";
import * as settingsService from "../src/modules/settings/settings.service";
import { runTool, toolDefinitions } from "../src/modules/ai/ai.tools";
import { chat, replaceUnknownPhones } from "../src/modules/ai/ai.service";

const mockGemini = jest.fn();
jest.mock("@google/genai", () => ({
  GoogleGenAI: jest.fn(() => ({ interactions: { create: mockGemini } })),
}));
jest.mock("../src/modules/settings/settings.service");
jest.mock("../src/modules/content/content.service");
jest.mock("../src/utils/email.util");
jest.mock("../src/utils/razorpay.util");
jest.mock("../src/modules/hall/hall.service", () => ({
  ...jest.requireActual("../src/modules/hall/hall.service"),
  listHalls: jest.fn(),
  listPackages: jest.fn(),
  getHallById: jest.fn(),
  isDateOpenForEnquiry: jest.fn(),
}));

const settings = jest.mocked(settingsService);
const hall = {
  _id: "64a1f9c9e1b2c3d4e5f60001",
  name: "Test Hall",
  seatedCapacity: 300,
  floatingCapacity: 1000,
  minimumNoticeDays: 7,
  contactPhone: "9999999999",
  spaces: [],
  eventTypes: [],
  features: [],
};

const call = async (name: string, args: unknown) => {
  const { result, isError } = await runTool(name, args);
  return { ...JSON.parse(result), isError };
};
const refund = (args: unknown) => call("check_refund_eligibility", args);

/** Runs the real cancelBooking() at a given moment and reports what it decided. */
async function bookingServiceRefunds(checkIn: string, at: string): Promise<boolean | "closed"> {
  jest.setSystemTime(new Date(at));
  const booking = {
    _id: "b1",
    status: "confirmed",
    guestEmail: "guest@example.com",
    advancePaid: 1000,
    checkInDate: new Date(checkIn),
    bookingReference: "7V-TEST",
    hotelId: "h1",
  };
  let decided: boolean | undefined;
  jest.spyOn(HotelBooking, "findOne").mockResolvedValue(booking as never);
  jest.spyOn(HotelBooking, "findByIdAndUpdate").mockResolvedValue(booking as never);
  jest.spyOn(HotelBooking, "findOneAndUpdate").mockImplementation(((_: unknown, update: any) => {
    decided = update.$set.refundEligible;
    return Promise.resolve({ ...booking, ...update.$set });
  }) as never);
  try {
    await cancelBooking("7V-TEST", { guestEmail: "guest@example.com" });
  } catch (err) {
    if (/Only future bookings/.test((err as Error).message)) return "closed";
    throw err;
  }
  return decided!;
}

// cancelBooking() sends its emails without waiting for them, so its log lines can
// arrive after a test has ended.
beforeAll(() => {
  console.log = () => {};
});

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2027-01-01T06:00:00Z") });
  jest.spyOn(Hotel, "findById").mockResolvedValue({ name: "Test Hotel" } as never);
  jest.spyOn(console, "error").mockImplementation(() => {});
  delete process.env.CANCELLATION_FREE_WINDOW_HOURS;
  jest.spyOn(Hotel, "find").mockReturnValue({ sort: async () => [] } as never);
  jest.spyOn(Restaurant, "find").mockReturnValue({ sort: async () => [] } as never);
  settings.getStoredSettingValue.mockResolvedValue(undefined);
  settings.getPublicSettings.mockResolvedValue({ booking: {}, legal: {} });
  jest.mocked(contentService.getFaqs).mockResolvedValue([]);
  jest.mocked(contentService.getActiveOffers).mockResolvedValue([]);
  jest.mocked(hallService.listHalls).mockResolvedValue([hall] as never);
  jest.mocked(hallService.getHallById).mockResolvedValue(hall as never);
  jest.mocked(hallService.isDateOpenForEnquiry).mockResolvedValue(false);
  jest.mocked(hallService.listPackages).mockResolvedValue([
    { name: "Royal", priceLabel: "On request", suitableForMinGuests: 800, suitableForMaxGuests: 1200 },
  ] as never);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  mockGemini.mockReset();
});

describe("check_refund_eligibility", () => {
  // Check-in 20 Jan 2027, 24-hour window: the cutoff is 19 Jan, 5:30 am in India.
  const checkIn = "2027-01-20";

  test.each([
    ["well before the cutoff", "2027-01-15", "10:00", "eligible"],
    ["one minute before the cutoff", "2027-01-19", "05:29", "eligible"],
    ["exactly at the cutoff", "2027-01-19", "05:30", "eligible"],
    ["one minute after the cutoff", "2027-01-19", "05:31", "not_eligible"],
    ["10 am the day before (the wrong answer found in the audit)", "2027-01-19", "10:00", "not_eligible"],
    ["23 hours before a 2 pm check-in", "2027-01-19", "15:00", "not_eligible"],
    ["just before the check-in date begins", "2027-01-20", "05:29", "not_eligible"],
    ["when the check-in date begins", "2027-01-20", "05:30", "cannot_cancel_online"],
  ])("%s", async (_name, cancelDate, cancelTime, status) => {
    const result = await refund({ checkIn, cancelDate, cancelTime });
    expect(result.status).toBe(status);
    expect(result.refundEligible).toBe(status === "eligible");
    expect(result.refundCutoff.iso).toBe("2027-01-19T00:00:00.000Z");
    expect(result.refundCutoff.indiaTime).toMatch(/19 January 2027.*5:30 am/i);

    const actual = await bookingServiceRefunds(checkIn, `${cancelDate}T${cancelTime}:00+05:30`);
    expect(actual).toBe(status === "cannot_cancel_online" ? "closed" : status === "eligible");
  });

  test("matches cancelBooking() to the millisecond, for several windows", async () => {
    for (const hours of [0, 12, 24, 48, 72]) {
      settings.getStoredSettingValue.mockResolvedValue(hours);
      const cutoff = new Date(checkIn).getTime() - hours * 3_600_000;
      for (const offset of [-1, 0, 1]) {
        const at = new Date(cutoff + offset).toISOString();
        const actual = await bookingServiceRefunds(checkIn, at); // also sets "now"
        const tool = await refund({ checkIn });
        expect([hours, offset, tool.refundEligible]).toEqual([hours, offset, actual === true]);
      }
    }
  });

  test("window comes from the admin setting, then env, then 24", async () => {
    process.env.CANCELLATION_FREE_WINDOW_HOURS = "48";
    expect((await refund({ checkIn })).refundCutoff.iso).toBe("2027-01-18T00:00:00.000Z");
    settings.getStoredSettingValue.mockResolvedValue(72);
    expect((await refund({ checkIn })).refundCutoff.iso).toBe("2027-01-17T00:00:00.000Z");
  });

  test("a date without a time", async () => {
    expect((await refund({ checkIn, cancelDate: "2027-01-18" })).status).toBe("eligible");
    const cutoffDay = await refund({ checkIn, cancelDate: "2027-01-19" });
    expect(cutoffDay.status).toBe("depends_on_time");
    expect(cutoffDay.refundEligible).toBeNull();
    expect((await refund({ checkIn, cancelDate: "2027-01-20" })).refundEligible).toBe(false);
  });

  test("month, year and leap-day boundaries", async () => {
    const iso = async (date: string) => (await refund({ checkIn: date })).refundCutoff.iso;
    expect(await iso("2027-02-01")).toBe("2027-01-31T00:00:00.000Z");
    expect(await iso("2028-01-01")).toBe("2027-12-31T00:00:00.000Z");
    expect(await iso("2028-03-01")).toBe("2028-02-29T00:00:00.000Z");
  });

  test.each([
    [{}],
    [{ checkIn: "2027-02-30" }],
    [{ checkIn, cancelDate: "tomorrow" }],
    [{ checkIn, cancelDate: "2027-01-19", cancelTime: "25:00" }],
    [{ checkIn, cancelTime: "10:00" }],
  ])("rejects bad arguments %j", async (args) => {
    expect((await refund(args)).isError).toBe(true);
  });
});

describe("marriage hall enquiry limit", () => {
  const info = (guestCount?: number) => call("get_business_info", { topic: "marriage_hall", guestCount });

  test.each([
    [800, true],
    [1000, true],
    [1001, false],
    [1100, false],
    [1200, false],
  ])("%i guests: online form allowed = %s", async (guestCount, allowed) => {
    const result = await info(guestCount);
    expect(result.onlineEnquiry.canSubmitOnline).toBe(allowed);
    expect(result.enquiryUrl).toBe(allowed ? "/marriage-hall/availability" : undefined);
    if (!allowed) expect(result.onlineEnquiry.answer).toContain("must call the team on 9999999999");

    // The date is mocked as taken, so an accepted count fails later, on the date.
    const enquiry = createEnquiry({ hallId: hall._id, eventDate: "2027-06-01", guestCount } as never);
    await expect(enquiry).rejects.toThrow(allowed ? /date is no longer available/ : /accommodates up to 1000/);
  });

  test("package size and form limit are separate", async () => {
    jest.mocked(hallService.listPackages).mockResolvedValue([
      { name: "Gold", suitableForMinGuests: 100, suitableForMaxGuests: 400 },
    ] as never);
    const result = await info();
    expect(result.packages[0]).toMatchObject({ packageMinGuests: 100, packageMaxGuests: 400 });
    expect(result.onlineEnquiry.maxGuestsAcceptedByForm).toBe(1000);
  });

  test("a package larger than the venue has its maximum withheld", async () => {
    const result = await info(); // Royal: 1200 guests in a venue for 1000
    expect(result.packages[0].packageMaxGuests).toBeUndefined();
    expect(result.notConfirmed).toContain("maximum guests for the Royal package");
  });

  test("no form link when enquiries are switched off", async () => {
    settings.getPublicSettings.mockResolvedValue({ booking: { hallEnquiriesEnabled: false }, legal: {} });
    const result = await info(500);
    expect(result.onlineEnquiry.canSubmitOnline).toBe(false);
    expect(result.enquiryUrl).toBeUndefined();
  });
});

describe("saved records and FAQs", () => {
  const info = (topic: string) => call("get_business_info", { topic });
  const useHall = (changes: object) =>
    jest.mocked(hallService.listHalls).mockResolvedValue([{ ...hall, ...changes }] as never);

  test("FAQs are kept apart from the record, with the rule attached", async () => {
    jest.mocked(contentService.getFaqs).mockResolvedValue([
      { question: "How many guests?", answer: "Up to 800 seated." },
    ] as never);
    const result = await info("marriage_hall");
    expect(result.seatedCapacity).toBe(300);
    expect(result.faqs).toBeUndefined();
    expect(result.description).toBeUndefined();
    expect(result.introduction.rule).toMatch(/proves nothing/);
    expect(result.generalFaqs.rule).toMatch(/may be out of date/);
    expect(result.generalFaqs.items).toEqual([{ question: "How many guests?", answer: "Up to 800 seated." }]);
  });

  test("empty hall fields are listed as not confirmed, 0 is a real value", async () => {
    jest.mocked(hallService.listPackages).mockResolvedValue([{ name: "Gold" }] as never);
    expect((await info("marriage_hall")).notConfirmed).toEqual([
      "number of parking spaces",
      "number of guest rooms",
      "facilities",
    ]);
    useHall({ parkingCapacity: 0, guestRooms: 7, features: [{ name: "Lift" }] });
    expect((await info("marriage_hall")).notConfirmed).toEqual([]);
    useHall({ seatedCapacity: 0, parkingCapacity: 0, guestRooms: 7, features: [{ name: "Lift" }] });
    const zero = await info("marriage_hall");
    expect(zero.seatedCapacity).toBeUndefined(); // a venue for nobody means "not filled in"
    expect(zero.notConfirmed).toEqual(["total seated capacity"]);
    expect(zero.parkingCapacity).toBe(0);
  });

  test("the real refund rule is marked as above any published policy text", async () => {
    settings.getPublicSettings.mockResolvedValue({
      booking: {},
      legal: { refundPolicy: "Full refund any time." },
    });
    const result = await info("booking_policies");
    expect(result.hotel.cancellation).toMatch(/at least 24 hours before 5:30 am/);
    expect(result.publishedTextRule).toMatch(/go by the hotel fields/);
    expect(result.refundPolicy).toBe("Full refund any time.");
  });

  test("capacities that contradict each other are withheld, the others stay", async () => {
    useHall({
      spaces: [
        { label: "Main", seated: 600, floating: 900 },
        { label: "Terrace", seated: 120, floating: 200 },
      ],
    });
    const result = await info("marriage_hall");
    expect(result.seatedCapacity).toBeUndefined();
    expect(result.floatingCapacity).toBe(1000);
    expect(result.spaces[0]).toEqual({ label: "Main", floating: 900 });
    expect(result.spaces[1]).toEqual({ label: "Terrace", seated: 120, floating: 200 });
    expect(result.notConfirmed[0]).toBe("total seated capacity, and seated capacity of Main");
    // The enquiry form's limit is a working rule, not a claim about the venue.
    expect(result.onlineEnquiry.maxGuestsAcceptedByForm).toBe(1000);
  });

  test("restaurant: a day without saved hours is not confirmed", async () => {
    jest.spyOn(Restaurant, "find").mockReturnValue({
      sort: async () => [
        {
          _id: hall._id,
          name: "R",
          features: [{ name: "AC" }],
          averageCostForTwo: 900,
          serviceHours: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
            dayOfWeek,
            openTime: "12:00",
            closeTime: "22:00",
            isClosed: dayOfWeek === 1,
          })),
        },
      ],
    } as never);
    jest.spyOn(DiningArea, "find").mockReturnValue({ sort: async () => [] } as never);
    const result = await info("restaurant");
    expect(result.notConfirmed).toEqual(["Sunday opening hours"]);
    expect(result.openingHours[0]).toEqual({ day: "Monday", hours: "Closed" });
    expect(result.reservationNote).toMatch(/No table can be booked on Monday/);

    const on = async (date: string) =>
      (await call("get_business_info", { topic: "restaurant", date })).requestedDate;
    expect(await on("2027-04-05")).toMatchObject({ day: "Monday, 2027-04-05", hours: "Closed" });
    expect(await on("2027-04-06")).toEqual({ day: "Tuesday, 2027-04-06", hours: "12:00-22:00" });
    expect(await on("2027-04-11")).toEqual({ day: "Sunday, 2027-04-11", hours: "Not confirmed" });
    expect((await call("get_business_info", { topic: "restaurant", date: "Monday" })).isError).toBe(true);
  });

  test("hotel: carries the booking terms and lists what is missing", async () => {
    settings.getPublicSettings.mockResolvedValue({ booking: { hotelAdvancePercent: 100 }, legal: {} });
    jest.spyOn(Hotel, "find").mockReturnValue({
      sort: async () => [{ _id: hall._id, name: "H", checkInTime: "14:00", amenities: [] }],
    } as never);
    jest.spyOn(Room, "find").mockReturnValue({ sort: async () => [] } as never);
    const result = await info("hotel");
    expect(result.checkInTime).toBe("14:00");
    expect(result.bookingTerms.advancePaymentPercent).toBe(100);
    expect(result.notConfirmed).toEqual(["star rating", "check-out time", "facilities", "room types and prices"]);
  });
});

test("space capacities survive being read from real Mongoose documents", async () => {
  const doc = new Hall({
    ...hall,
    spaces: [{ label: "Lawn", seated: 200, floating: 400, description: "Garden" }],
  });
  jest.mocked(hallService.listHalls).mockResolvedValue([doc] as never);
  const result = await call("get_business_info", { topic: "marriage_hall" });
  expect(result.spaces).toEqual([{ label: "Lawn", seated: 200, floating: 400, description: "Garden" }]);
});

describe("phone numbers in replies", () => {
  const phones = ["09993542874"];

  test("an invented number is replaced, in any format", () => {
    for (const fake of ["+91-7672-234567", "98765 43210", "07672234567"]) {
      expect(replaceUnknownPhones(`Call ${fake} now.`, phones, "")).toBe("Call 09993542874 now.");
    }
    expect(replaceUnknownPhones("Call 9876543210.", [], "")).toBe("Call our front desk.");
  });

  test("saved numbers, the customer's own number, dates, prices and links are left alone", () => {
    const text =
      "Call 9993542874 or +91 99935 42874. ₹3,50,000 for 2027-04-10 to 2027-04-12: /hotel/rooms?checkInDate=2027-04-10&checkOutDate=2027-04-12";
    expect(replaceUnknownPhones(text, phones, "")).toBe(text);
    expect(replaceUnknownPhones("You typed 9000000001.", phones, "my number is 9000000001")).toBe("You typed 9000000001.");
  });

  test("the saved number goes into the prompt and a made-up one never reaches the customer", async () => {
    process.env.GEMINI_API_KEY = "test";
    mockGemini.mockResolvedValueOnce({ steps: [], output_text: "Please call +91-7672-234567." });
    await expect(chat({ message: "Casino?", history: [] })).resolves.toBe("Please call 9999999999.");
    expect(mockGemini.mock.calls[0][0].system_instruction).toContain("marriage hall 9999999999");
  });
});

describe("Gemini cannot change the result", () => {
  test("extra arguments are ignored and the backend's decision is what goes back", async () => {
    process.env.GEMINI_API_KEY = "test";
    const args = {
      checkIn: "2027-01-20",
      cancelDate: "2027-01-19",
      cancelTime: "10:00",
      refundEligible: true,
      status: "eligible",
      freeWindowHours: 1,
    };
    mockGemini
      .mockResolvedValueOnce({
        steps: [{ type: "function_call", id: "c1", name: "check_refund_eligibility", arguments: args }],
      })
      .mockResolvedValueOnce({ steps: [], output_text: "No refund." });

    await expect(chat({ message: "Refund?", history: [] })).resolves.toBe("No refund.");
    const sent = mockGemini.mock.calls[1][0].input.at(-1);
    expect(sent.type).toBe("function_result");
    expect(JSON.parse(sent.result[0].text)).toMatchObject({ status: "not_eligible", refundEligible: false });
  });

  test("only the three registered tools run", async () => {
    expect(toolDefinitions.map((tool) => tool.name)).toEqual([
      "check_room_availability",
      "get_business_info",
      "check_refund_eligibility",
    ]);
    expect((await call("cancel_booking", {})).error).toBe("Unknown tool.");
  });
});
