import { z, ZodError } from "zod";
import * as hotelService from "../hotel/hotel.service";
import * as restaurantService from "../restaurant/restaurant.service";
import * as hallService from "../hall/hall.service";
import * as contentService from "../content/content.service";
import { getPublicSettings, getStoredSettingValue } from "../settings/settings.service";
import { ApiError } from "../../utils/apiError.util";
import {
  BUSINESS_TOPICS,
  businessInfoArgsSchema,
  isoDate,
  roomAvailabilityArgsSchema,
} from "./ai.validation";

/**
 * The tools the AI may use. They only read, and only through the same services
 * the public website uses, so the AI can never see more than a visitor.
 *
 * Anything that needs working out (rooms per group, refund cutoffs, limits) is
 * worked out here. A language model is unreliable at date and number logic, so
 * it only gets results to explain.
 *
 * `toolDefinitions` is what Gemini sees. `runTool` is what actually executes.
 */

// ---------- DEFINITIONS (sent to Gemini) ----------
export const toolDefinitions = [
  {
    type: "function" as const,
    name: "check_room_availability",
    description:
      "Checks live hotel room availability and the total price for given dates. Use it whenever the customer asks about free rooms or a stay. For room types and nightly prices in general, such as the cheapest room, use get_business_info with topic hotel and do not ask for dates. Needs both dates and the number of adults: ask the customer for whatever is missing instead of guessing.",
    parameters: {
      type: "object",
      properties: {
        checkIn: { type: "string", description: "Check-in date, YYYY-MM-DD" },
        checkOut: { type: "string", description: "Check-out date, YYYY-MM-DD. Must be after check-in" },
        adults: { type: "integer", description: "Number of adults" },
        children: { type: "integer", description: "Number of children, if any" },
        maxBudgetPerNight: {
          type: "number",
          description: "Most the customer wants to pay per night in rupees, for the whole group. Only if they mention a budget",
        },
      },
      required: ["checkIn", "checkOut", "adults"],
    },
  },
  {
    type: "function" as const,
    name: "get_business_info",
    description:
      "Gets real information about 7 Vachan. Use it for any question about facilities, timings, address, contact, food, packages, FAQs, offers or policies. Call it again with another topic if the question covers several.",
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: [...BUSINESS_TOPICS],
          description:
            "hotel: details, facilities, check-in time, room types with nightly prices, FAQs. restaurant: timings, cuisine, dining areas, FAQs. restaurant_menu: dishes and prices. marriage_hall: capacity, spaces, parking, guest rooms, bridal suite, wedding facilities, packages, FAQs. offers: current offers for all three. booking_policies: advance payment, cancellation, published policies.",
        },
        guestCount: {
          type: "integer",
          description:
            "marriage_hall only: number of guests at the event. Always send it when the customer mentions a guest count",
        },
        date: {
          type: "string",
          description:
            "restaurant only: the date the customer asks about, YYYY-MM-DD. For a weekday name, send its next date",
        },
      },
      required: ["topic"],
    },
  },
  {
    type: "function" as const,
    name: "check_refund_eligibility",
    description:
      "Works out whether cancelling an online hotel booking would refund the advance. Use it for every question about a refund or cancellation that involves a date or time. Never calculate hours or eligibility yourself. Needs the check-in date: ask for it if missing.",
    parameters: {
      type: "object",
      properties: {
        checkIn: { type: "string", description: "Check-in date of the booking, YYYY-MM-DD" },
        cancelDate: {
          type: "string",
          description: "Date the customer would cancel, YYYY-MM-DD. Leave out if they mean right now",
        },
        cancelTime: {
          type: "string",
          description: "Time they would cancel, 24-hour HH:MM, India time. Only if they mention a time",
        },
      },
      required: ["checkIn"],
    },
  },
];

// ---------- TOOL 1: check_room_availability ----------
async function checkRoomAvailability(rawArgs: unknown) {
  const { checkIn, checkOut, adults, children, maxBudgetPerNight } =
    roomAvailabilityArgsSchema.parse(rawArgs);

  const [hotel] = await hotelService.listHotels();
  if (!hotel) throw new ApiError(404, "Hotel details are not available right now.");

  const from = new Date(checkIn);
  const to = new Date(checkOut);
  const nights = hotelService.enumerateDates(from, to).length;
  const guests = adults + children; // the booking form counts every guest the same way

  const [rooms, settings] = await Promise.all([
    hotelService.listRoomsForHotel(String(hotel._id)),
    getPublicSettings(),
  ]);

  // Free units per room type come from the same function the booking flow uses.
  const checked = await Promise.all(
    rooms.map(async (room) => {
      const roomsAvailable = await hotelService.getAvailableCount(String(room._id), from, to, room);
      // Same capacity rule as a real booking: guests <= maxOccupancy x number of rooms.
      const roomsNeeded = Math.ceil(guests / room.maxOccupancy);
      return {
        capacityLeft: roomsAvailable * room.maxOccupancy,
        fits: roomsAvailable >= roomsNeeded,
        details: {
          name: room.name,
          category: room.categoryName,
          amenities: room.amenities,
          maxGuestsPerRoom: room.maxOccupancy,
          roomsAvailable,
          roomsNeeded,
          pricePerRoomPerNight: room.basePrice,
          totalPerNight: room.basePrice * roomsNeeded,
          totalForStay: room.basePrice * roomsNeeded * nights,
          bookingUrl: `/hotel/booking?room=${room.slug}`,
        },
      };
    })
  );

  const fitting = checked.filter((room) => room.fits).map((room) => room.details);
  const matchingRooms = fitting.filter(
    (room) => maxBudgetPerNight === undefined || room.totalPerNight <= maxBudgetPerNight
  );

  let note = "The customer must enter the dates again on the booking page.";
  if (fitting.length === 0) {
    const capacityLeft = checked.reduce((sum, room) => sum + room.capacityLeft, 0);
    note =
      capacityLeft >= guests
        ? "No single room type has enough free rooms for this group. Different room types can be combined in one booking on the booking page."
        : "The hotel does not have enough free rooms for this group on these dates.";
  } else if (matchingRooms.length === 0) {
    note = "Nothing is free within this budget. overBudgetRooms lists what is available above it.";
  } else {
    // Spelled out because the model otherwise sometimes skips a room from the list.
    const names = matchingRooms.map((room) => room.name).join(", ");
    note = `Tell the customer about all ${matchingRooms.length} matching room types: ${names}. ${note}`;
  }

  return {
    checkIn,
    checkOut,
    nights,
    guests,
    currency: "INR",
    onlineBookingOpen: settings.booking.hotelEnabled !== false,
    matchingRooms,
    ...(matchingRooms.length === 0 && fitting.length > 0 ? { overBudgetRooms: fitting } : {}),
    note,
    allRoomsUrl: `/hotel/rooms?checkInDate=${checkIn}&checkOutDate=${checkOut}`,
  };
}

// ---------- TOOL 2: get_business_info ----------

//
// Two kinds of source. The saved record (fields an admin edits in the property and
// package forms) is current. FAQs are free text that nobody is forced to update when
// a record changes, so they go out under their own name with a rule attached. The
// prompt repeats the rule ("Which source to trust").

const FAQ_RULE =
  "These answers were written separately and may be out of date. Answer questions about house rules, what is allowed and how things work from them directly. Never take a number, time, price, capacity, facility, dish or package detail from them: those come from the other fields, and if they are not there, the team must confirm.";

/**
 * The property's description, kept apart for the same reason as the FAQs: it is
 * free text, and it goes on mentioning a pool after the pool is taken off the list.
 */
const introduction = (text: string) => ({
  rule: "Advertising text. Use it only when asked to describe the place. It proves nothing: if it names a facility, service, entertainment or number that is not in the other fields, treat that as unknown, say the team must confirm it, and do not say the text mentions it.",
  text,
});

/** FAQs and running offers, the way each public page shows them. */
async function getFaqsAndOffers(vertical: "hotel" | "restaurant" | "hall", ownerId: string) {
  const [faqs, offers] = await Promise.all([
    contentService.getFaqs(vertical, ownerId),
    contentService.getActiveOffers(vertical, ownerId),
  ]);
  return {
    offers: offers.map(({ title, description, validTo }) => ({
      title,
      description,
      validUntil: validTo.toISOString().slice(0, 10),
    })),
    generalFaqs: {
      rule: FAQ_RULE,
      items: faqs.map(({ question, answer }) => ({ question, answer })),
    },
  };
}

/** For figures where 0 can only mean "not filled in", such as a venue's capacity. */
const positive = (value?: number | null) => (value && value > 0 ? value : undefined);

/** Names of the record's own fields that are empty, so the AI is told they are unknown. */
function missingFacts(facts: Record<string, unknown>): string[] {
  return Object.entries(facts)
    .filter(([, value]) => value == null || value === "" || (Array.isArray(value) && value.length === 0))
    .map(([name]) => name);
}

async function getHotelInfo() {
  const [hotel] = await hotelService.listHotels();
  if (!hotel) throw new ApiError(404, "Hotel details are not available right now.");
  const id = String(hotel._id);
  const [rooms, content, policies] = await Promise.all([
    hotelService.listRoomsForHotel(id),
    getFaqsAndOffers("hotel", id),
    getBookingPolicies(),
  ]);
  return {
    name: hotel.name,
    starRating: hotel.starRating ?? undefined,
    // From the hotel record, as on the website. Settings has its own check-in
    // time, but that field is marked "not yet active" and nothing reads it.
    checkInTime: hotel.checkInTime,
    checkOutTime: hotel.checkOutTime,
    address: hotel.address,
    phone: hotel.contactPhone,
    facilities: hotel.amenities.map((amenity) => amenity.name),
    roomTypes: rooms.map((room) => ({
      name: room.name,
      category: room.categoryName,
      maxGuests: room.maxOccupancy,
      pricePerNight: room.basePrice,
      amenities: room.amenities,
    })),
    bookingTerms: policies.hotel,
    notConfirmed: missingFacts({
      "star rating": hotel.starRating,
      "check-in time": hotel.checkInTime,
      "check-out time": hotel.checkOutTime,
      facilities: hotel.amenities,
      "room types and prices": rooms,
    }),
    introduction: introduction(hotel.description),
    ...content,
    pageUrl: "/hotel",
  };
}

async function getRestaurant() {
  const [restaurant] = await restaurantService.listRestaurants();
  if (!restaurant) throw new ApiError(404, "Restaurant details are not available right now.");
  return restaurant;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Opening hours on one date, so the AI never has to work out which weekday it is. */
function hoursOnDate(serviceHours: { dayOfWeek: number; openTime: string; closeTime: string; isClosed: boolean }[], date: string) {
  const weekday = new Date(date).getUTCDay(); // as createReservation() reads the date
  const hours = serviceHours.find((h) => h.dayOfWeek === weekday);
  const day = `${WEEKDAYS[weekday]}, ${date}`;
  if (!hours) return { day, hours: "Not confirmed" };
  if (hours.isClosed) {
    return { day, hours: "Closed", tableBooking: "Not possible on this date, because the restaurant is closed." };
  }
  return { day, hours: `${hours.openTime}-${hours.closeTime}` };
}

async function getRestaurantInfo(date?: string) {
  const restaurant = await getRestaurant();
  const id = String(restaurant._id);
  const [areas, content, settings] = await Promise.all([
    restaurantService.listDiningAreas(id),
    getFaqsAndOffers("restaurant", id),
    getPublicSettings(),
  ]);
  const closedDays = restaurant.serviceHours.filter((h) => h.isClosed).map((h) => WEEKDAYS[h.dayOfWeek]);
  return {
    name: restaurant.name,
    cuisines: restaurant.cuisineTypes,
    openingHours: restaurant.serviceHours.map((day) => ({
      day: WEEKDAYS[day.dayOfWeek],
      hours: day.isClosed ? "Closed" : `${day.openTime}-${day.closeTime}`,
    })),
    ...(date ? { requestedDate: hoursOnDate(restaurant.serviceHours, date) } : {}),
    reservationTimes: restaurant.reservationSlots,
    reservationNote: `reservationTimes are the sittings offered, not free tables. You cannot see whether a table is free: only the reservation page shows that.${
      closedDays.length > 0
        ? ` No table can be booked on ${closedDays.join(" or ")}: the restaurant is closed.`
        : ""
    }`,
    maxPartySizeOnline: restaurant.maxPartySize,
    averageCostForTwo: positive(restaurant.averageCostForTwo),
    address: restaurant.address,
    phone: restaurant.contactPhone,
    facilities: restaurant.features.map((feature) => feature.name),
    diningAreas: areas.map(({ name, description, minimumSpend }) => ({ name, description, minimumSpend })),
    onlineReservationsOpen: settings.booking.restaurantEnabled !== false,
    notConfirmed: missingFacts({
      // Every day needs a saved row: a day without one is unknown, not open.
      ...Object.fromEntries(
        WEEKDAYS.map((name, day) => [
          `${name} opening hours`,
          restaurant.serviceHours.find((h) => h.dayOfWeek === day),
        ])
      ),
      facilities: restaurant.features,
      "average cost for two": positive(restaurant.averageCostForTwo),
    }),
    introduction: introduction(restaurant.description),
    ...content,
    reservationUrl: "/restaurant/reserve",
  };
}

async function getRestaurantMenu() {
  const id = String((await getRestaurant())._id);
  const [categories, items] = await Promise.all([
    restaurantService.listMenuCategories(id),
    restaurantService.listMenuItems(id),
  ]);
  // Named in the note as well, because the flag on a dish is easy for the model to miss.
  const unavailable = items.filter((item) => !item.isAvailable).map((item) => item.name);
  return {
    currency: "INR",
    menu: categories.map((category) => ({
      category: category.name,
      dishes: items
        .filter((item) => String(item.categoryId) === String(category._id))
        .map((item) => ({
          name: item.name,
          description: item.description,
          price: item.price,
          foodType: item.foodType,
          availableNow: item.isAvailable,
          chefSpecial: item.isChefSpecial,
          todaysSpecial: item.isTodaysSpecial,
        })),
    })),
    note: `Online food ordering is not available yet.${
      unavailable.length > 0
        ? ` Not available right now: ${unavailable.join(", ")}. Say so whenever you mention them.`
        : ""
    }`,
    pageUrl: "/restaurant/menu",
  };
}

// guestCount is only used for the marriage hall, date only for the restaurant.
const businessInfoDetailsSchema = businessInfoArgsSchema.extend({
  guestCount: z.number().int().positive().optional(),
  date: isoDate.optional(),
});

/**
 * A single space cannot seat more than the whole venue. When the saved figures say
 * so, one of them is wrong and we can't tell which, so neither is given to the AI.
 */
function checkCapacities(hall: {
  seatedCapacity: number;
  floatingCapacity: number;
  spaces: { label: string; seated: number; floating: number; description?: string }[];
}) {
  const unclear = (kind: "seated" | "floating", venue: number) =>
    hall.spaces.filter((space) => space[kind] > venue).map((space) => space.label);
  const seated = unclear("seated", hall.seatedCapacity);
  const floating = unclear("floating", hall.floatingCapacity);

  return {
    ...(seated.length === 0 ? { seatedCapacity: positive(hall.seatedCapacity) } : {}),
    ...(floating.length === 0 ? { floatingCapacity: positive(hall.floatingCapacity) } : {}),
    // Fields are named one by one: these are Mongoose documents, and `...rest` on a
    // document copies none of its values.
    spaces: hall.spaces.map((space) => ({
      label: space.label,
      ...(seated.includes(space.label) ? {} : { seated: space.seated }),
      ...(floating.includes(space.label) ? {} : { floating: space.floating }),
      description: space.description,
    })),
    notConfirmed: [
      ...(seated.length > 0 ? [`total seated capacity, and seated capacity of ${seated.join(", ")}`] : []),
      ...(floating.length > 0 ? [`total floating capacity, and floating capacity of ${floating.join(", ")}`] : []),
      ...missingFacts({
        "total seated capacity": seated.length > 0 || positive(hall.seatedCapacity),
        "total floating capacity": floating.length > 0 || positive(hall.floatingCapacity),
      }),
    ],
  };
}

async function getHallInfo(guestCount?: number) {
  const [hall] = await hallService.listHalls();
  if (!hall) throw new ApiError(404, "Marriage hall details are not available right now.");
  const id = String(hall._id);
  const [packages, content, settings] = await Promise.all([
    hallService.listPackages(id),
    getFaqsAndOffers("hall", id),
    getPublicSettings(),
  ]);
  // The same limit createEnquiry() enforces in enquiry.service.ts. A package can be
  // listed for more guests than the online form accepts.
  const onlineLimit = hall.floatingCapacity;
  const enquiriesOpen = settings.booking.hallEnquiriesEnabled !== false;
  const overLimit = guestCount !== undefined && guestCount > onlineLimit;
  const canEnquireOnline = enquiriesOpen && !overLimit;
  const capacity = checkCapacities(hall);
  // A package for more guests than the venue holds is a mistake in one of the two
  // records, so its maximum is withheld like any other contradiction.
  const isTooBig = (pkg: { suitableForMaxGuests?: number }) =>
    (pkg.suitableForMaxGuests ?? 0) > hall.floatingCapacity;

  return {
    name: hall.name,
    ...capacity,
    notConfirmed: [
      ...capacity.notConfirmed,
      ...packages.filter(isTooBig).map((pkg) => `maximum guests for the ${pkg.name} package`),
      ...missingFacts({
        "number of parking spaces": hall.parkingCapacity,
        "number of guest rooms": hall.guestRooms,
        facilities: hall.features,
        packages,
      }),
    ],
    eventTypes: hall.eventTypes,
    facilities: hall.features.map((feature) => feature.name),
    parkingCapacity: hall.parkingCapacity,
    guestRooms: hall.guestRooms,
    minimumNoticeDays: hall.minimumNoticeDays,
    address: hall.address,
    phone: hall.contactPhone,
    packages: packages.map((pkg) => ({
      name: pkg.name,
      description: pkg.description,
      price: pkg.priceLabel, // text such as "On request", never a number
      inclusions: pkg.inclusions,
      // What the package is designed for. Not the online enquiry limit.
      packageMinGuests: positive(pkg.suitableForMinGuests),
      packageMaxGuests: isTooBig(pkg) ? undefined : positive(pkg.suitableForMaxGuests),
    })),
    onlineEnquiry: {
      open: enquiriesOpen,
      maxGuestsAcceptedByForm: onlineLimit,
      ...(guestCount !== undefined ? { guestCount, canSubmitOnline: canEnquireOnline } : {}),
      ...(overLimit
        ? {
            answer: `An event for ${guestCount} guests cannot be requested through the website, because the online form accepts at most ${onlineLimit}. The customer must call the team on ${hall.contactPhone}, who will confirm whether the venue and a package can host this many.`,
            note: "Give this answer. A package's guest range is not a confirmation, so do not say yes to the event or the package. Do not include any /marriage-hall/availability link in this reply.",
          }
        : {
            note: `The online form accepts up to ${onlineLimit} guests, even where a package is listed for more. Above that, the customer must call the team on ${hall.contactPhone}.`,
          }),
    },
    introduction: introduction(hall.description),
    ...content,
    // Left out when the form would reject the enquiry, so it can't be offered.
    ...(canEnquireOnline ? { enquiryUrl: "/marriage-hall/availability" } : {}),
  };
}

async function getOffers() {
  const [[hotel], [restaurant], [hall]] = await Promise.all([
    hotelService.listHotels(),
    restaurantService.listRestaurants(),
    hallService.listHalls(),
  ]);
  const offersFor = async (vertical: "hotel" | "restaurant" | "hall", owner?: { _id: unknown }) =>
    owner ? (await getFaqsAndOffers(vertical, String(owner._id))).offers : [];
  const [hotelOffers, restaurantOffers, hallOffers] = await Promise.all([
    offersFor("hotel", hotel),
    offersFor("restaurant", restaurant),
    offersFor("hall", hall),
  ]);
  return {
    hotel: hotelOffers,
    restaurant: restaurantOffers,
    marriageHall: hallOffers,
    note: "An empty list means there is no running offer.",
  };
}

async function getBookingPolicies() {
  const { booking, legal } = await getPublicSettings();
  const freeWindowHours = await getFreeWindowHours();
  const published = (text: unknown) =>
    typeof text === "string" && text.trim() ? text.trim() : "Not published. The team must confirm.";
  return {
    hotel: {
      advancePaymentPercent: booking.hotelAdvancePercent,
      cancellation: `The advance is refunded if the booking is cancelled at least ${freeWindowHours} hours before ${STAY_DATE_START} on the check-in date (not before the check-in time). Later than that, it is not refunded.`,
      note: "For any specific date or time, use check_refund_eligibility. Never work it out yourself.",
    },
    restaurant: "Table reservations are confirmed instantly, with no payment.",
    marriageHall: "Enquiry only. A date is held only after the team confirms it, and nothing is charged online.",
    publishedTextRule:
      "The texts below are written by hand. For hotel advance, cancellation and refund, the hotel fields above are what the booking system really does: if a text says something else, go by the hotel fields.",
    cancellationPolicy: published(legal.cancellationPolicy),
    refundPolicy: published(legal.refundPolicy),
    termsAndConditions: published(legal.termsAndConditions),
    privacyPolicy: published(legal.privacyPolicy),
  };
}

async function getBusinessInfo(rawArgs: unknown) {
  const { topic, guestCount, date } = businessInfoDetailsSchema.parse(rawArgs);
  switch (topic) {
    case "hotel":
      return getHotelInfo();
    case "restaurant":
      return getRestaurantInfo(date);
    case "restaurant_menu":
      return getRestaurantMenu();
    case "marriage_hall":
      return getHallInfo(guestCount);
    case "offers":
      return getOffers();
    case "booking_policies":
      return getBookingPolicies();
  }
}

// ---------- TOOL 3: check_refund_eligibility ----------
//
// The rule belongs to cancelBooking() in hotel/booking.service.ts and is not
// exported, so it is mirrored here:
//   refundable when  (checkInDate - time of cancelling) >= free window hours
// tests/ai.tools.test.ts runs the real cancelBooking() next to this tool and fails
// if the two ever disagree.
//
// Bookings store checkInDate as midnight UTC, which is 5:30 am in India. The hours
// are counted to that moment, not to the 2 pm check-in time.
const STAY_DATE_START = "5:30 am India time";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Same order as the booking service: admin setting, then env, then 24. */
async function getFreeWindowHours(): Promise<number> {
  const candidates = [
    await getStoredSettingValue("booking", "cancellationFreeWindowHours"),
    process.env.CANCELLATION_FREE_WINDOW_HOURS,
  ];
  const configured = candidates.find(
    (value) => value !== undefined && value !== null && value !== "" && Number.isFinite(Number(value))
  );
  return Math.max(0, configured === undefined ? 24 : Number(configured));
}

const refundArgsSchema = z
  .object({
    checkIn: isoDate,
    cancelDate: isoDate.optional(),
    cancelTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Must be a 24-hour time such as 10:00.")
      .optional(),
  })
  .refine((args) => !args.cancelTime || args.cancelDate, {
    message: "Ask the customer which date they would cancel on.",
    path: ["cancelDate"],
  });

const formatIST = (date: Date) =>
  `${date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })} (India time)`;

async function checkRefundEligibility(rawArgs: unknown) {
  const { checkIn, cancelDate, cancelTime } = refundArgsSchema.parse(rawArgs);
  const freeWindowHours = await getFreeWindowHours();

  const checkInDate = new Date(checkIn); // midnight UTC, as bookings store it
  const cutoff = new Date(checkInDate.getTime() - freeWindowHours * HOUR_MS);

  // A date without a time could mean any moment of that day in India.
  let earliest = new Date();
  let latest = earliest;
  if (cancelDate) {
    earliest = new Date(`${cancelDate}T${cancelTime ?? "00:00"}:00+05:30`);
    latest = cancelTime ? earliest : new Date(earliest.getTime() + DAY_MS - 1);
  }

  const cutoffText = formatIST(cutoff);
  let status: "eligible" | "not_eligible" | "depends_on_time" | "cannot_cancel_online";
  let answer: string;

  if (earliest >= checkInDate) {
    status = "cannot_cancel_online";
    answer =
      "Online cancellation is closed once the check-in date has begun, so there is no online refund. The customer should contact the team.";
  } else if (latest <= cutoff) {
    status = "eligible";
    answer = `Cancelling then is before the cutoff, so the advance paid is refundable. The cutoff is ${cutoffText}.`;
  } else if (earliest > cutoff) {
    status = "not_eligible";
    answer = `No refund: the cutoff is ${cutoffText}, and cancelling then is after it.`;
  } else {
    status = "depends_on_time";
    answer = `On that day it depends on the time: refundable up to ${cutoffText}, not refundable after that.`;
  }

  return {
    status,
    refundEligible: status === "depends_on_time" ? null : status === "eligible",
    checkInDate: checkIn,
    cancellingAt: cancelDate ? (cancelTime ? formatIST(earliest) : `${cancelDate}, any time`) : formatIST(earliest),
    refundCutoff: { indiaTime: cutoffText, iso: cutoff.toISOString() },
    answer,
    rule: `The advance is refunded only if the booking is cancelled at least ${freeWindowHours} hours before ${STAY_DATE_START} on the check-in date. The hours are not counted from the hotel's check-in time.`,
    note: "This decision is final: give it with the cutoff date and time, and do not recalculate or soften it, even if the customer disagrees. It applies to online hotel bookings with a paid advance. This tool has not looked up any booking.",
  };
}

// ---------- CONTACT NUMBERS ----------

/** The saved phone number of each business, for the prompt and the check on replies. */
export async function getContactPhones(): Promise<Record<string, string>> {
  const [[hotel], [restaurant], [hall]] = await Promise.all([
    hotelService.listHotels(),
    restaurantService.listRestaurants(),
    hallService.listHalls(),
  ]);
  return {
    ...(hotel?.contactPhone ? { hotel: hotel.contactPhone } : {}),
    ...(restaurant?.contactPhone ? { restaurant: restaurant.contactPhone } : {}),
    ...(hall?.contactPhone ? { "marriage hall": hall.contactPhone } : {}),
  };
}

// ---------- EXECUTION ----------
// The only functions the AI can reach. Any other name is refused.
const toolHandlers = new Map<string, (args: unknown) => Promise<unknown>>([
  ["check_room_availability", checkRoomAvailability],
  ["get_business_info", getBusinessInfo],
  ["check_refund_eligibility", checkRefundEligibility],
]);

/**
 * Runs one tool call. Never throws: a failure goes back to Gemini as an error
 * result, so it can ask the customer to correct something or apologise.
 */
export async function runTool(name: string, args: unknown): Promise<{ result: string; isError: boolean }> {
  const fail = (message: string) => ({ result: JSON.stringify({ error: message }), isError: true });

  const handler = toolHandlers.get(name);
  if (!handler) return fail("Unknown tool.");

  try {
    return { result: JSON.stringify(await handler(args)), isError: false };
  } catch (err) {
    if (err instanceof ZodError) {
      return fail(err.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" "));
    }
    // 4xx messages are written for customers. Anything else stays in our log.
    if (err instanceof ApiError && err.statusCode < 500) return fail(err.message);
    console.error(`AI tool ${name} failed:`, err instanceof Error ? err.message : err);
    return fail("This information could not be loaded right now.");
  }
}
