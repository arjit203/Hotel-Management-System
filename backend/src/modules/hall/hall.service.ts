import { isValidObjectId } from "mongoose";
import { Hall } from "./models/hall.model";
import { HallPackage } from "./models/hallPackage.model";
import { HallShowcase, HallShowcaseType } from "./models/hallShowcase.model";
import { HallAvailability, HallDateStatus } from "./models/hallAvailability.model";
import { HallEnquiry } from "./models/hallEnquiry.model";
import { ApiError } from "../../utils/apiError.util";
import {
  CreateHallInput,
  UpdateHallInput,
  CreateHallPackageInput,
  UpdateHallPackageInput,
  CreateHallShowcaseInput,
  ShowcaseQueryInput,
} from "./hall.validation";

/**
 * Marriage Hall content + availability service.
 *
 * Enquiry handling lives in `enquiry.service.ts`, mirroring how the Restaurant
 * module splits content from reservations.
 */

/**
 * Normalise to midnight UTC. A hall is booked for a whole calendar day, never a
 * time slot, so every date comparison in this module happens at day granularity
 * — the same convention `RoomAvailability` and `TableAvailability` use.
 */
export function startOfDayUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** A malformed id in a URL is a 404, not a Mongoose CastError surfacing as a 500. */
function assertObjectId(id: string, notFound: string): void {
  if (!isValidObjectId(id)) throw new ApiError(404, notFound);
}

// ============================================================
// HALL
// ============================================================

export async function listHalls(filters: { branchId?: string } = {}) {
  const query: Record<string, unknown> = { isActive: true };
  if (filters.branchId) query.branchId = filters.branchId;
  return Hall.find(query).sort({ createdAt: -1 });
}

export async function getHallBySlug(slug: string) {
  const hall = await Hall.findOne({ slug, isActive: true });
  if (!hall) throw new ApiError(404, "Marriage hall not found.");
  return hall;
}

export async function getHallById(id: string) {
  assertObjectId(id, "Marriage hall not found.");
  const hall = await Hall.findById(id);
  if (!hall || !hall.isActive) throw new ApiError(404, "Marriage hall not found.");
  return hall;
}

export async function createHall(input: CreateHallInput) {
  const existing = await Hall.findOne({ slug: input.slug });
  if (existing) throw new ApiError(409, "A marriage hall with that slug already exists.");
  return Hall.create(input);
}

/** `null` means "clear this field", so it is removed rather than stored as null. */
function setAndClear(updates: Record<string, unknown>) {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, 1> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) $unset[key] = 1;
    else if (value !== undefined) $set[key] = value;
  }
  return { $set, ...(Object.keys($unset).length > 0 ? { $unset } : {}) };
}

export async function updateHall(id: string, updates: UpdateHallInput) {
  assertObjectId(id, "Marriage hall not found.");
  if (updates.slug) {
    const clash = await Hall.findOne({ slug: updates.slug, _id: { $ne: id } });
    if (clash) throw new ApiError(409, "Another marriage hall already uses that slug.");
  }
  const hall = await Hall.findByIdAndUpdate(id, setAndClear(updates), { new: true });
  if (!hall) throw new ApiError(404, "Marriage hall not found.");
  return hall;
}

/**
 * Soft delete, blocked while live enquiries exist — same guard style as
 * `deleteHotel` (which refuses while active rooms/bookings remain). Deleting a
 * hall out from under a family mid-conversation would strand the enquiry.
 */
export async function deleteHall(id: string) {
  assertObjectId(id, "Marriage hall not found.");
  const liveEnquiries = await HallEnquiry.countDocuments({
    hallId: id,
    status: { $in: ["pending", "reviewing", "approved", "confirmed"] },
  });
  if (liveEnquiries > 0) {
    throw new ApiError(
      409,
      `Cannot deactivate a hall with ${liveEnquiries} open enquiry/enquiries. Close or decline them first.`
    );
  }

  const hall = await Hall.findByIdAndUpdate(id, { isActive: false }, { new: true });
  if (!hall) throw new ApiError(404, "Marriage hall not found.");
  return hall;
}

// ============================================================
// PACKAGES
// ============================================================

export async function listPackages(hallId: string) {
  return HallPackage.find({ hallId, isActive: true }).sort({ displayOrder: 1, name: 1 });
}

export async function getPackageById(id: string) {
  assertObjectId(id, "Package not found.");
  const pkg = await HallPackage.findById(id);
  if (!pkg || !pkg.isActive) throw new ApiError(404, "Package not found.");
  return pkg;
}

/** Every package of a hall, inactive ones included, active first. Admin only. */
export async function listPackagesForAdmin(hallId: string) {
  await getHallById(hallId);
  return HallPackage.find({ hallId }).sort({ isActive: -1, displayOrder: 1, name: 1 });
}

/**
 * Slugs are unique per hall and a removed package keeps its own, so the message
 * says when the slug belongs to one that can simply be switched back on.
 */
async function assertPackageSlugFree(hallId: string, slug: string, exceptId?: string) {
  const clash = await HallPackage.findOne({
    hallId,
    slug,
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  });
  if (!clash) return;
  throw new ApiError(
    409,
    clash.isActive
      ? "A package with that slug already exists for this hall."
      : `The inactive package "${clash.name}" already uses that slug. Reactivate it, or choose another slug.`
  );
}

function assertGuestRange(min?: number | null, max?: number | null) {
  if (min != null && max != null && min > max) {
    throw new ApiError(400, "Minimum guest count cannot exceed the maximum.");
  }
}

export async function createPackage(hallId: string, input: CreateHallPackageInput) {
  await getHallById(hallId);
  await assertPackageSlugFree(hallId, input.slug);
  assertGuestRange(input.suitableForMinGuests, input.suitableForMaxGuests);

  return HallPackage.create({ ...input, hallId });
}

export async function updatePackage(id: string, updates: UpdateHallPackageInput) {
  assertObjectId(id, "Package not found.");
  const current = await HallPackage.findById(id);
  if (!current) throw new ApiError(404, "Package not found.");

  if (updates.slug && updates.slug !== current.slug) {
    await assertPackageSlugFree(String(current.hallId), updates.slug, id);
  }
  // Only one end of the range may be in this update, so check it with the saved other end.
  if (updates.suitableForMinGuests !== undefined || updates.suitableForMaxGuests !== undefined) {
    assertGuestRange(
      updates.suitableForMinGuests === undefined ? current.suitableForMinGuests : updates.suitableForMinGuests,
      updates.suitableForMaxGuests === undefined ? current.suitableForMaxGuests : updates.suitableForMaxGuests
    );
  }

  const pkg = await HallPackage.findByIdAndUpdate(id, setAndClear(updates), { new: true });
  if (!pkg) throw new ApiError(404, "Package not found.");
  return pkg;
}

export async function deletePackage(id: string) {
  assertObjectId(id, "Package not found.");
  const pkg = await HallPackage.findByIdAndUpdate(id, { isActive: false }, { new: true });
  if (!pkg) throw new ApiError(404, "Package not found.");
  return pkg;
}

// ============================================================
// SHOWCASES — decoration / catering / dining / floral
// ============================================================

export async function listShowcases(hallId: string, filters: ShowcaseQueryInput = {}) {
  const query: Record<string, unknown> = { hallId, isActive: true };
  if (filters.type) query.showcaseType = filters.type;
  if (filters.category) query.category = filters.category;
  return HallShowcase.find(query).sort({ displayOrder: 1, title: 1 });
}

/** Groups one section's entries by category — what each showcase page renders. */
export async function getShowcaseSection(hallId: string, showcaseType: HallShowcaseType) {
  const entries = await HallShowcase.find({ hallId, showcaseType, isActive: true }).sort({
    displayOrder: 1,
    title: 1,
  });

  const categories = Array.from(new Set(entries.map((e) => e.category)));
  return { showcaseType, categories, entries };
}

export async function getShowcaseById(id: string) {
  assertObjectId(id, "Showcase entry not found.");
  const entry = await HallShowcase.findById(id);
  if (!entry || !entry.isActive) throw new ApiError(404, "Showcase entry not found.");
  return entry;
}

export async function createShowcase(hallId: string, input: CreateHallShowcaseInput) {
  await getHallById(hallId);
  return HallShowcase.create({ ...input, hallId });
}

export async function updateShowcase(id: string, updates: Partial<CreateHallShowcaseInput>) {
  assertObjectId(id, "Showcase entry not found.");
  const entry = await HallShowcase.findByIdAndUpdate(id, updates, { new: true });
  if (!entry) throw new ApiError(404, "Showcase entry not found.");
  return entry;
}

export async function deleteShowcase(id: string) {
  assertObjectId(id, "Showcase entry not found.");
  const entry = await HallShowcase.findByIdAndUpdate(id, { isActive: false }, { new: true });
  if (!entry) throw new ApiError(404, "Showcase entry not found.");
  return entry;
}

// ============================================================
// AVAILABILITY CALENDAR
// ============================================================

export interface CalendarDay {
  /** YYYY-MM-DD, so the client never has to parse a timezone. */
  date: string;
  status: HallDateStatus;
  /** Present only for admin reads — the public route strips it. */
  reason?: string;
}

/**
 * Builds the public month calendar.
 *
 * Status precedence, highest first:
 *   1. an explicit admin override (`blocked` / `booked` / `tentative` / `available`)
 *   2. a `confirmed` enquiry on that date            → booked
 *   3. a `pending` or `reviewing` enquiry            → tentative
 *   4. otherwise                                     → available
 *
 * `approved` deliberately does NOT mark a date booked. Approval means the venue
 * is willing and the offline conversation has started; the date is only held
 * once an admin confirms. Several families can be in conversation about the same
 * auspicious date, and showing it as gone would lose the others.
 *
 * An admin override always wins, so staff can force a date open or shut
 * regardless of what the enquiries say.
 */
export async function getCalendar(
  hallId: string,
  year: number,
  /** 1-12, as a human would write it. */
  month: number,
  monthsToLoad = 1,
  includeReasons = false
): Promise<{ from: string; to: string; days: CalendarDay[] }> {
  await getHallById(hallId);

  const from = new Date(Date.UTC(year, month - 1, 1));
  // Day 0 of the month after the range = the last day of the range.
  const to = new Date(Date.UTC(year, month - 1 + monthsToLoad, 0));

  const [overrides, enquiries] = await Promise.all([
    HallAvailability.find({ hallId, date: { $gte: from, $lte: to } }),
    HallEnquiry.find({
      hallId,
      eventDate: { $gte: from, $lte: to },
      status: { $in: ["pending", "reviewing", "confirmed"] },
    }).select("eventDate status"),
  ]);

  const overrideByDate = new Map<string, { status: HallDateStatus; reason?: string }>();
  for (const o of overrides) {
    overrideByDate.set(toDateKey(o.date), { status: o.status, reason: o.reason });
  }

  const enquiryStatusByDate = new Map<string, HallDateStatus>();
  for (const e of enquiries) {
    const key = toDateKey(e.eventDate);
    const derived: HallDateStatus = e.status === "confirmed" ? "booked" : "tentative";
    // A confirmed enquiry outranks a tentative one on the same date.
    if (derived === "booked" || !enquiryStatusByDate.has(key)) {
      enquiryStatusByDate.set(key, derived);
    }
  }

  const days: CalendarDay[] = [];
  for (
    let cursor = new Date(from);
    cursor <= to;
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate() + 1))
  ) {
    const key = toDateKey(cursor);
    const override = overrideByDate.get(key);
    const status: HallDateStatus = override?.status ?? enquiryStatusByDate.get(key) ?? "available";

    days.push({
      date: key,
      status,
      ...(includeReasons && override?.reason ? { reason: override.reason } : {}),
    });
  }

  return { from: toDateKey(from), to: toDateKey(to), days };
}

function toDateKey(date: Date): string {
  return startOfDayUTC(new Date(date)).toISOString().slice(0, 10);
}

/**
 * Admin override for one date.
 *
 * Setting a date back to `available` deletes the row rather than storing an
 * "available" marker — the collection holds only genuine overrides, so an empty
 * collection means "nothing is blocked", which is what the calendar assumes.
 */
export async function setAvailability(
  hallId: string,
  input: { date: string; status: HallDateStatus; reason?: string }
) {
  await getHallById(hallId);
  const date = startOfDayUTC(new Date(input.date));

  if (input.status === "available") {
    // A confirmed family holds this date. Opening it would let a second family
    // enquire for a day that is already promised; un-confirm the enquiry instead.
    const held = await HallEnquiry.exists({ hallId, eventDate: date, status: "confirmed" });
    if (held) {
      throw new ApiError(
        409,
        "A confirmed enquiry holds this date. Change that enquiry's status first to release it."
      );
    }
    await HallAvailability.findOneAndDelete({ hallId, date });
    return { hallId, date, status: "available" as const, cleared: true };
  }

  return HallAvailability.findOneAndUpdate(
    { hallId, date },
    { hallId, date, status: input.status, reason: input.reason },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
}

/**
 * Applies one status across an inclusive date range.
 *
 * Capped at 366 days so a mistyped year can't try to write a decade of rows.
 * Uses the same single-date logic per day, so "available" still deletes rather
 * than storing a marker — clearing a range and setting one behave identically.
 */
export async function setAvailabilityRange(
  hallId: string,
  input: { from: string; to: string; status: HallDateStatus; reason?: string }
) {
  await getHallById(hallId);

  const from = startOfDayUTC(new Date(input.from));
  const to = startOfDayUTC(new Date(input.to));

  if (from > to) throw new ApiError(400, "The end date cannot be before the start date.");

  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  if (days > 366) {
    throw new ApiError(400, "That range is longer than a year. Please split it up.");
  }

  const dates: Date[] = [];
  for (let i = 0; i < days; i += 1) {
    dates.push(new Date(from.getTime() + i * 86_400_000));
  }

  if (input.status === "available") {
    // Same rule as the single-date override: never open a date a confirmed
    // enquiry holds.
    const held = await HallEnquiry.find({
      hallId,
      eventDate: { $in: dates },
      status: "confirmed",
    })
      .select("eventDate")
      .lean();
    if (held.length > 0) {
      const list = held.map((e) => toDateKey(e.eventDate)).join(", ");
      throw new ApiError(
        409,
        `Confirmed enquiries hold ${list}. Change those enquiries' status first to release them.`
      );
    }
    const result = await HallAvailability.deleteMany({ hallId, date: { $in: dates } });
    return { hallId, from, to, status: input.status, cleared: result.deletedCount ?? 0, applied: 0 };
  }

  // One upsert per day. bulkWrite rather than a loop of awaits, so a 90-day
  // block is a single round-trip instead of ninety.
  //
  // `reason` is spread in only when set: an explicit `undefined` inside `$set`
  // is both a Mongoose typing error and semantically wrong — it would clear an
  // existing note rather than leave it alone.
  const operations = dates.map((date) => ({
    updateOne: {
      filter: { hallId, date },
      update: {
        $set: {
          hallId,
          date,
          status: input.status,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      },
      upsert: true,
    },
  }));

  await HallAvailability.bulkWrite(
    operations as Parameters<typeof HallAvailability.bulkWrite>[0]
  );

  return { hallId, from, to, status: input.status, applied: dates.length, cleared: 0 };
}

export async function listAvailabilityOverrides(hallId: string) {
  assertObjectId(hallId, "Marriage hall not found.");
  return HallAvailability.find({ hallId }).sort({ date: 1 });
}

/** True when the date is free to enquire about. Used before accepting a form. */
export async function isDateOpenForEnquiry(hallId: string, date: Date): Promise<boolean> {
  const day = startOfDayUTC(date);

  const override = await HallAvailability.findOne({ hallId, date: day });
  if (override && (override.status === "booked" || override.status === "blocked")) return false;
  // An admin can force a date open even if an enquiry sits on it.
  if (override && override.status === "available") return true;

  const confirmed = await HallEnquiry.countDocuments({
    hallId,
    eventDate: day,
    status: "confirmed",
  });
  return confirmed === 0;
}
