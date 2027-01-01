import { z } from "zod";
import { availabilityQuerySchema } from "../hotel/hotel.validation";

// Size limits keep each request small: every character sent costs tokens.
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_HISTORY_ITEMS = 10;

// The browser keeps the conversation and sends the recent part back each time.
// Only plain text from "user" / "assistant" is accepted, so a caller can never
// supply a system prompt of their own.
export const chatSchema = z.object({
  message: z.string().trim().min(1, "Please type a message.").max(MAX_MESSAGE_LENGTH),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      })
    )
    .max(MAX_HISTORY_ITEMS)
    .default([]),
});

export type ChatInput = z.infer<typeof chatSchema>;

// ---------- TOOL ARGUMENTS ----------
// Arguments come from the AI model, so they are checked exactly like user input.

// Strict on purpose: `new Date("2027-02-30")` silently becomes 2 March.
export const isoDate = z.string().refine((value) => {
  const date = new Date(value);
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, "Must be a real calendar date in YYYY-MM-DD format.");

export const roomAvailabilityArgsSchema = z
  .object({
    checkIn: isoDate,
    checkOut: isoDate,
    adults: z.number().int().min(1).max(100),
    children: z.number().int().min(0).max(100).default(0),
    maxBudgetPerNight: z.number().positive().optional(),
  })
  .refine((args) => args.checkOut > args.checkIn, {
    message: "Check-out must be after check-in.",
    path: ["checkOut"],
  })
  .superRefine((args, ctx) => {
    // The hotel module's own rules: no past dates, stay length, booking horizon.
    const stay = availabilityQuerySchema.safeParse({ checkIn: args.checkIn, checkOut: args.checkOut });
    if (!stay.success) stay.error.issues.forEach((issue) => ctx.addIssue(issue));
  });

export const BUSINESS_TOPICS = [
  "hotel",
  "restaurant",
  "restaurant_menu",
  "marriage_hall",
  "offers",
  "booking_policies",
] as const;

export const businessInfoArgsSchema = z.object({ topic: z.enum(BUSINESS_TOPICS) });
