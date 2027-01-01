import { ChefHat, Leaf, Users, CalendarCheck } from "lucide-react";
import type { ValuePoint } from "@/components/sections/ValueProps";

/**
 * The Restaurant module's copy for the shared `ValueProps` section.
 *
 * Kept beside the module that owns it — exactly as `HOTEL_VALUE_POINTS` lives
 * beside the shared component for the Hotel. The section component itself is
 * shared and content-agnostic; only this array is vertical-specific.
 */
export const RESTAURANT_VALUE_POINTS: ValuePoint[] = [
  {
    icon: ChefHat,
    title: "The Full Menu",
    desc: "Every dish with its price, and a clear mark for vegetarian and non-vegetarian.",
  },
  {
    icon: Leaf,
    title: "Timings Day By Day",
    desc: "Opening hours for each day of the week, including any day we are closed.",
  },
  {
    icon: Users,
    title: "Choose Your Seating",
    desc: "See each dining area and how many it seats, then pick the one you want.",
  },
  {
    icon: CalendarCheck,
    title: "Instant Reservation",
    desc: "Real-time table availability. Confirmed the moment you book — no waiting on a call back.",
  },
];
