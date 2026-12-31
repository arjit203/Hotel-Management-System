import { ZodError } from "zod";
import * as hotelService from "../hotel/hotel.service";
import * as restaurantService from "../restaurant/restaurant.service";
import * as hallService from "../hall/hall.service";
import * as contentService from "../content/content.service";
import { getPublicSettings } from "../settings/settings.service";
import { ApiError } from "../../utils/apiError.util";
import { BUSINESS_TOPICS, businessInfoArgsSchema, roomAvailabilityArgsSchema } from "./ai.validation";

/**
 * The two tools the AI may use. Both only read, and only through the same
 * services the public website uses, so the AI can never see more than a visitor.
 *
 * `toolDefinitions` is what Gemini sees. `runTool` is what actually executes.
 */

// ---------- DEFINITIONS (sent to Gemini) ----------
export const toolDefinitions = [
  {
    type: "function" as const,
    name: "check_room_availability",
    description:
      "Checks live hotel room availability and prices for given dates. Use it whenever the customer asks about free rooms, room prices or a stay. Needs both dates and the number of adults: ask the customer for whatever is missing instead of guessing.",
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
            "hotel: details, facilities, check-in time, room types, FAQs. restaurant: timings, cuisine, dining areas, FAQs. restaurant_menu: dishes and prices. marriage_hall: capacity, facilities, packages, FAQs. offers: current offers for all three. booking_policies: advance payment, cancellation, published policies.",
        },
      },
      required: ["topic"],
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

/** FAQs and running offers, the way each public page shows them. */
async function getFaqsAndOffers(vertical: "hotel" | "restaurant" | "hall", ownerId: string) {
  const [faqs, offers] = await Promise.all([
    contentService.getFaqs(vertical, ownerId),
    contentService.getActiveOffers(vertical, ownerId),
  ]);
  return {
    faqs: faqs.map(({ question, answer }) => ({ question, answer })),
    offers: offers.map(({ title, description, validTo }) => ({
      title,
      description,
      validUntil: validTo.toISOString().slice(0, 10),
    })),
  };
}

async function getHotelInfo() {
  const [hotel] = await hotelService.listHotels();
  if (!hotel) throw new ApiError(404, "Hotel details are not available right now.");
  const id = String(hotel._id);
  const [rooms, content] = await Promise.all([
    hotelService.listRoomsForHotel(id),
    getFaqsAndOffers("hotel", id),
  ]);
  return {
    name: hotel.name,
    description: hotel.description,
    starRating: hotel.starRating,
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

async function getRestaurantInfo() {
  const restaurant = await getRestaurant();
  const id = String(restaurant._id);
  const [areas, content, settings] = await Promise.all([
    restaurantService.listDiningAreas(id),
    getFaqsAndOffers("restaurant", id),
    getPublicSettings(),
  ]);
  return {
    name: restaurant.name,
    description: restaurant.description,
    cuisines: restaurant.cuisineTypes,
    openingHours: restaurant.serviceHours.map((day) => ({
      day: WEEKDAYS[day.dayOfWeek],
      hours: day.isClosed ? "Closed" : `${day.openTime}-${day.closeTime}`,
    })),
    reservationTimes: restaurant.reservationSlots,
    maxPartySizeOnline: restaurant.maxPartySize,
    averageCostForTwo: restaurant.averageCostForTwo,
    address: restaurant.address,
    phone: restaurant.contactPhone,
    facilities: restaurant.features.map((feature) => feature.name),
    diningAreas: areas.map(({ name, description, minimumSpend }) => ({ name, description, minimumSpend })),
    onlineReservationsOpen: settings.booking.restaurantEnabled !== false,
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
    note: "Online food ordering is not available yet.",
    pageUrl: "/restaurant/menu",
  };
}

async function getHallInfo() {
  const [hall] = await hallService.listHalls();
  if (!hall) throw new ApiError(404, "Marriage hall details are not available right now.");
  const id = String(hall._id);
  const [packages, content, settings] = await Promise.all([
    hallService.listPackages(id),
    getFaqsAndOffers("hall", id),
    getPublicSettings(),
  ]);
  return {
    name: hall.name,
    description: hall.description,
    seatedCapacity: hall.seatedCapacity,
    floatingCapacity: hall.floatingCapacity,
    spaces: hall.spaces.map(({ label, seated, floating, description }) => ({
      label,
      seated,
      floating,
      description,
    })),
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
      minGuests: pkg.suitableForMinGuests,
      maxGuests: pkg.suitableForMaxGuests,
    })),
    enquiriesOpen: settings.booking.hallEnquiriesEnabled !== false,
    ...content,
    enquiryUrl: "/marriage-hall/availability",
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
  const published = (text: unknown) =>
    typeof text === "string" && text.trim() ? text.trim() : "Not published. The team must confirm.";
  return {
    hotel: {
      advancePaymentPercent: booking.hotelAdvancePercent,
      // Mirrors cancelBooking() in booking.service.ts, which counts the hours to
      // the start of the check-in date rather than to the check-in time.
      cancellation: `Free up to ${booking.cancellationFreeWindowHours} hours before the check-in date begins: the advance paid is refunded. Later than that, the advance is not refunded.`,
    },
    restaurant: "Table reservations are confirmed instantly, with no payment.",
    marriageHall: "Enquiry only. A date is held only after the team confirms it, and nothing is charged online.",
    cancellationPolicy: published(legal.cancellationPolicy),
    refundPolicy: published(legal.refundPolicy),
    termsAndConditions: published(legal.termsAndConditions),
    privacyPolicy: published(legal.privacyPolicy),
  };
}

async function getBusinessInfo(rawArgs: unknown) {
  const { topic } = businessInfoArgsSchema.parse(rawArgs);
  switch (topic) {
    case "hotel":
      return getHotelInfo();
    case "restaurant":
      return getRestaurantInfo();
    case "restaurant_menu":
      return getRestaurantMenu();
    case "marriage_hall":
      return getHallInfo();
    case "offers":
      return getOffers();
    case "booking_policies":
      return getBookingPolicies();
  }
}

// ---------- EXECUTION ----------
// The only functions the AI can reach. Any other name is refused.
const toolHandlers = new Map<string, (args: unknown) => Promise<unknown>>([
  ["check_room_availability", checkRoomAvailability],
  ["get_business_info", getBusinessInfo],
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
