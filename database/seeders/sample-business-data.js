/**
 * TEMPORARY SAMPLE BUSINESS DATA for the development database. None of it is
 * verified: it exists so the site and the AI concierge can be tested before the
 * owner enters the real details in the admin panel.
 *
 * Descriptions deliberately name no facilities, prices or capacities: those have their own
 * fields, and repeating them in text is how the two come to disagree.
 *
 * Every record is matched by slug (rooms, packages, categories) or name/question,
 * and written through the app's own validation and services.
 */
const MARK = "Sample text for testing. Replace it in the admin panel.";

const week = (hours) =>
  [1, 2, 3, 4, 5, 6, 0].map((dayOfWeek) => ({ dayOfWeek, isClosed: false, ...(hours[dayOfWeek] || hours.default) }));
const names = (...list) => list.map((name) => ({ name }));

module.exports = {
  hotel: {
    slug: "7vachan-grand-patna",
    values: {
      description: `A comfortable city hotel in Satna for families and business guests. ${MARK}`,
      checkInTime: "14:00",
      checkOutTime: "11:00",
      amenities: names(
        "Free WiFi",
        "Swimming Pool",
        "24-hour Front Desk",
        "Room Service",
        "Lift",
        "Power Backup",
        "On-site Parking",
        "Laundry Service"
      ),
    },
    rooms: {
      deluxe: {
        name: "Deluxe Room",
        description: `A quiet double room with a queen bed, for one or two guests. ${MARK}`,
        basePrice: 1800,
        amenities: ["AC", "Free WiFi", "TV", "Geyser"],
      },
      "beach-view": {
        name: "Executive Room",
        description: `A larger room with a sitting corner and an extra bed, for up to three guests. ${MARK}`,
        basePrice: 2400,
        amenities: ["AC", "Free WiFi", "TV", "Geyser", "Work Desk"],
      },
      "deluxe-city-view": {
        name: "Deluxe Room with City View",
        description: `A double room on the upper floors, facing the city. ${MARK}`,
        basePrice: 2800,
        amenities: ["AC", "Free WiFi", "TV", "Geyser", "Mini Fridge"],
      },
      "premium-launge": {
        name: "Premium Lounge Room",
        description: `A spacious room with a separate lounge area, for up to three guests. ${MARK}`,
        basePrice: 3200,
        amenities: ["AC", "Free WiFi", "TV", "Geyser", "Mini Fridge", "Sofa"],
      },
      "luxury-room": {
        name: "Luxury Room",
        description: `Our best room for two, with a king bed and a bathtub. ${MARK}`,
        basePrice: 4500,
        amenities: ["AC", "Free WiFi", "TV", "Geyser", "Mini Fridge", "Bathtub"],
      },
    },
    faqs: [
      ["What documents do I need at check-in?", "Every adult guest needs a government photo ID, such as Aadhaar, a passport or a driving licence."],
      ["Can I check in early or check out late?", "Often yes, if a room is free that day. Call the front desk the day before to ask."],
      ["Are pets allowed?", "Sorry, pets are not allowed in the hotel."],
      ["Do I need an account to book?", "No. You can book as a guest with your name, email and phone number."],
    ],
  },

  restaurant: {
    slug: "saat-vachan-kitchen",
    values: {
      description: `A family restaurant serving North Indian and Awadhi food. ${MARK}`,
      averageCostForTwo: 1200,
      // Closed on Monday; Friday and Saturday run past midnight.
      serviceHours: week({
        default: { openTime: "12:00", closeTime: "23:00" },
        1: { openTime: "12:00", closeTime: "23:00", isClosed: true },
        5: { openTime: "12:00", closeTime: "00:30" },
        6: { openTime: "12:00", closeTime: "00:30" },
      }),
      features: names("Air Conditioning", "Valet Parking", "Live Tandoor", "WiFi", "Private Dining", "Family Seating", "High Chairs"),
    },
    categories: [
      {
        name: "Desserts",
        slug: "desserts",
        displayOrder: 4,
        items: [
          { name: "Gulab Jamun", description: "Two warm milk dumplings in cardamom syrup.", price: 160, foodType: "veg" },
          { name: "Kulfi Falooda", description: "Saffron kulfi with rose falooda.", price: 190, foodType: "veg", isAvailable: false },
        ],
      },
      {
        name: "Beverages",
        slug: "beverages",
        displayOrder: 5,
        items: [
          { name: "Sweet Lassi", description: "Thick churned yoghurt, lightly sweetened.", price: 120, foodType: "veg" },
          { name: "Masala Chai", description: "Milk tea with ginger and cardamom.", price: 60, foodType: "veg" },
        ],
      },
    ],
    faqs: [
      ["Can we bring our own birthday cake?", "Yes, you can bring a cake. Tell us when you reserve and we will keep it chilled for you."],
      ["Is there a dress code?", "No. Smart casual is usual in the evening, but come as you are comfortable."],
    ],
  },

  hall: {
    slug: "7-vachan-marriage-hall-garden",
    values: {
      tagline: "Weddings and family celebrations in Satna",
      description: `A venue for weddings and family functions, large and small. ${MARK}`,
      // The three spaces add up to the venue: 300 + 220 + 80 seated, 500 + 380 + 120 floating.
      seatedCapacity: 600,
      floatingCapacity: 1000,
      spaces: [
        { label: "Grand Banquet Hall", seated: 300, floating: 500, description: "Air-conditioned main hall with a stage." },
        { label: "Emerald Lawn", seated: 220, floating: 380, description: "Open-air garden lawn beside the hall." },
        { label: "Terrace Pavilion", seated: 80, floating: 120, description: "Covered terrace for smaller functions." },
      ],
      parkingCapacity: 120,
      guestRooms: 12,
      minimumNoticeDays: 7,
      features: names(
        "Bridal Suite",
        "Air Conditioned Hall",
        "Open-air Lawn",
        "Valet Parking",
        "In-house Catering",
        "Power Backup",
        "Dedicated Event Manager"
      ),
    },
    packages: {
      silver: {
        name: "Silver",
        description: `One function in the Terrace Pavilion or Grand Banquet Hall. ${MARK}`,
        priceLabel: "₹900 per plate",
        suitableForMinGuests: 50,
        suitableForMaxGuests: 200,
        inclusions: ["One space for 6 hours", "Basic stage decoration", "Vegetarian buffet", "Valet parking"],
        highlights: ["Small functions", "6-hour slot", "Vegetarian buffet"],
        displayOrder: 1,
      },
      gold: {
        name: "Gold",
        description: `A full evening in the Grand Banquet Hall with themed decoration. ${MARK}`,
        priceLabel: "₹3,50,000 onwards",
        suitableForMinGuests: 150,
        suitableForMaxGuests: 400,
        inclusions: ["Grand Banquet Hall for 8 hours", "Themed stage and mandap", "Buffet with four live counters", "Bridal suite", "Valet parking"],
        highlights: ["Grand Banquet Hall", "Bridal suite", "Four live counters"],
        displayOrder: 2,
      },
      premium: {
        name: "Premium",
        description: `The hall and the lawn together for a full day. ${MARK}`,
        priceLabel: "₹7.5 lakh",
        suitableForMinGuests: 300,
        suitableForMaxGuests: 700,
        inclusions: ["Hall and lawn for a full day", "Designer stage and floral styling", "Buffet with six live counters", "Bridal suite and four guest rooms", "Sound and lighting"],
        highlights: ["Hall and lawn", "Full day", "Four guest rooms"],
        displayOrder: 3,
      },
      royal: {
        name: "Royal",
        description: `All three spaces for a wedding over two days. ${MARK}`,
        priceLabel: "On request",
        suitableForMinGuests: 500,
        suitableForMaxGuests: 1000,
        inclusions: ["All three spaces for two days", "Custom set design", "Custom menu for every function", "Bridal suite and all guest rooms", "Two event managers"],
        highlights: ["Whole venue", "Two days", "Custom design"],
        displayOrder: 4,
      },
      // Kept inactive, to test that it never reaches the site or the AI.
      "monsoon-special": {
        name: "Monsoon Special",
        description: `An off-season package that is switched off. ${MARK}`,
        priceLabel: "₹1,99,000",
        suitableForMinGuests: 50,
        suitableForMaxGuests: 150,
        inclusions: ["Terrace Pavilion for 5 hours"],
        highlights: ["Off-season"],
        displayOrder: 5,
        isActive: false,
      },
    },
    // Existing FAQs that quoted demo numbers, reworded so the record is the only source.
    rewordFaqs: {
      "How many guests can the venue hold?": "It depends on the space you choose and whether guests are seated or standing. The spaces can also be combined. Tell us your guest count and we will suggest the right one.",
      "Is parking available?": "Yes, there is on-site parking with valet help during functions.",
      "Do you have rooms for outstation guests?": "Yes, there are guest rooms on site. How many are included depends on the package.",
    },
    faqs: [["Can we visit the venue before deciding?", "Yes, please do. Send an enquiry or call us and the event manager will fix a time to show you around."]],
  },

  legal: {
    cancellationPolicy: `*Sample policy for testing. These are not the hotel's real terms.*

**Hotel:** you can cancel from the confirmation page or My Bookings until the check-in date begins. Whether the advance is refunded depends on how early you cancel.

**Restaurant:** table reservations are free to cancel.

**Marriage hall:** an enquiry can be withdrawn at any time. Nothing is charged online.`,
    refundPolicy: `*Sample policy for testing. These are not the hotel's real terms.*

An eligible refund of the hotel advance goes back to the original payment method. Banks usually take 5 to 7 working days to show it.`,
    privacyPolicy: `*Sample policy for testing. These are not the hotel's real terms.*

We use your name, email and phone number only to manage your booking, reservation or enquiry. Messages to the AI concierge are processed by Google Gemini, so please do not share personal or payment details there.`,
    termsAndConditions: `*Sample policy for testing. These are not the hotel's real terms.*

Guests must carry a government photo ID. Damage to rooms or property is charged at actual cost.`,
    lastReviewedOn: "Sample, not reviewed",
  },
};
