import {
  ShieldCheck,
  Sparkles,
  Clock,
  HeartHandshake,
  ChefHat,
  MapPin,
  type LucideIcon,
} from "lucide-react";
import Reveal from "@/components/motion/Reveal";
import TextReveal from "@/components/motion/TextReveal";
import { Stagger, StaggerItem } from "@/components/motion/Stagger";

/**
 * The Hotel module's copy, exported so the hotel page can keep passing exactly
 * what it rendered before. Other verticals pass their own `points`.
 */
export const HOTEL_VALUE_POINTS = [
  {
    icon: Sparkles,
    title: "Know Your Room",
    desc: "Every room page lists its own amenities, photographs, price and how many it sleeps.",
  },
  {
    icon: ShieldCheck,
    title: "Secure Payment",
    desc: "Online payments are processed by Razorpay and verified before a booking is confirmed.",
  },
  {
    icon: Clock,
    title: "Live Availability",
    desc: "See which rooms are free for your dates, and book without waiting for a call back.",
  },
  {
    icon: HeartHandshake,
    title: "Warm Hospitality",
    desc: "Personalised attention and genuine care — the hallmark of the 7 Vachan experience.",
  },
];

/**
 * The home page's copy. Deliberately different from `HOTEL_VALUE_POINTS`:
 * the home page is the estate's front door, and a band of four hotel-only
 * promises there ("every room is curated…") speaks for one third of the
 * business while ignoring the restaurant and the banquet hall entirely.
 *
 * Both lists describe only what the website does. Facilities and staffing are
 * facts about the business, so they come from the admin panel, never from here.
 */
export const ESTATE_VALUE_POINTS = [
  {
    icon: MapPin,
    title: "Stay, Dine, Celebrate",
    desc: "A hotel, a restaurant and a marriage hall, all in one place online.",
  },
  {
    icon: ChefHat,
    title: "Menu And Tables Online",
    desc: "Read the full menu and reserve a table online, with nothing to pay in advance.",
  },
  {
    icon: HeartHandshake,
    title: "We Call You Back",
    desc: "Send a marriage hall enquiry and our team will call you to talk it through.",
  },
  {
    icon: Clock,
    title: "Live Room Availability",
    desc: "See which rooms are free for your dates, and what they cost, before you book.",
  },
];

export interface ValuePoint {
  icon: LucideIcon;
  title: string;
  desc: string;
}

export default function ValueProps({
  points,
  eyebrow = "Our Promise",
  title = "Why guests return",
  flushTop = false,
}: {
  points: ValuePoint[];
  eyebrow?: string;
  title?: string;
  /** Drop the top padding when this band follows another dark section, so the
   *  two don't stack into one tall empty band of ink. */
  flushTop?: boolean;
}) {
  return (
    <section
      className={`section relative overflow-hidden bg-ink text-cream ${flushTop ? "!pt-4 sm:!pt-6 lg:!pt-8" : ""}`}
    >
      {/* Warm light bloom + a hairline grid of gold rules for depth. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 h-[380px] w-[880px] -translate-x-1/2 rounded-full bg-gold/[0.08] blur-[130px]"
      />

      <div className="container-luxe relative">
        {flushTop && <div aria-hidden="true" className="rule-fade-light mb-12 sm:mb-14 lg:mb-16" />}
        <div className="mx-auto mb-12 max-w-2xl text-center sm:mb-14">
          <Reveal duration={0.6}>
            <p className="section-eyebrow flex justify-center !text-gold-light">{eyebrow}</p>
          </Reveal>
          <TextReveal
            as="h2"
            text={title}
            className="font-display text-display-md font-normal text-cream"
            delay={0.05}
          />
        </div>

        <Stagger
          className="grid grid-cols-1 gap-px overflow-hidden rounded-luxe border border-cream/10 bg-cream/10 sm:grid-cols-2 lg:grid-cols-4"
          stagger={0.1}
        >
          {points.map(({ icon: Icon, title: pointTitle, desc }) => (
            <StaggerItem key={pointTitle}>
              {/* Hairline-divided cells: the 1px gaps come from the parent's
                  gap-px over a tinted background, so there are no double borders. */}
              <div className="group h-full bg-ink px-7 py-10 text-center transition-colors duration-600 ease-luxe hover:bg-ink-light">
                <span
                  className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-gold/25
                             transition-all duration-600 ease-luxe group-hover:border-gold/60 group-hover:bg-gold/10"
                >
                  <Icon
                    size={22}
                    strokeWidth={1.5}
                    className="text-gold transition-transform duration-600 ease-luxe group-hover:scale-110"
                  />
                </span>
                <h3 className="font-display text-[1.375rem] font-medium leading-snug text-cream">{pointTitle}</h3>
                <p className="mt-3 text-[0.9375rem] font-light leading-relaxed text-cream/75">{desc}</p>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
