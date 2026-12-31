import Link from "next/link";
import { NAV_LINKS } from "@/components/navLinks";

/**
 * Renders a concierge reply as plain text, turning page paths such as
 * `/hotel/rooms?checkInDate=…` into links with the page's own name.
 *
 * Only pages listed here become links. The text comes from an AI model, so an
 * invented path or an outside URL stays plain text, and nothing is ever
 * rendered as HTML.
 */
const PAGE_LABELS = new Map<string, string>([
  ...NAV_LINKS.flatMap((entry) => (entry.children ?? []).map((c): [string, string] => [c.href, c.label])),
  // After the children, whose first entry labels these same pages "Overview".
  ...NAV_LINKS.map((entry): [string, string] => [entry.href, entry.label]),
  ["/hotel/booking", "Book your stay"],
  ["/restaurant/reserve", "Reserve a table"],
]);

// Group 1 is what precedes the path, so "hotel/restaurant" is not a match.
const PATH = /(^|[\s("'])(\/(?:hotel|restaurant|marriage-hall)[\w\-/]*(?:\?[\w\-=&%]*)?)/g;

export default function ChatText({
  text,
  pathname,
  onNavigate,
}: {
  text: string;
  /** The page the visitor is on. */
  pathname: string;
  onNavigate: () => void;
}) {
  const parts: React.ReactNode[] = [];
  let last = 0;

  for (const match of Array.from(text.matchAll(PATH))) {
    const href = match[2];
    const path = href.split("?")[0];
    const label = PAGE_LABELS.get(path);
    if (!label) continue;

    const start = match.index! + match[1].length;
    parts.push(text.slice(last, start));
    last = start + href.length;

    const className =
      "font-medium text-gold-dark underline decoration-gold/50 underline-offset-4 transition-colors duration-300 hover:text-ink";
    parts.push(
      // The rooms page reads its dates from the URL only when it loads, so a link
      // to the page already open needs a real page load to take effect.
      path === pathname ? (
        <a key={start} href={href} className={className}>
          {label}
        </a>
      ) : (
        <Link key={start} href={href} onClick={onNavigate} className={className}>
          {label}
        </Link>
      )
    );
  }
  parts.push(text.slice(last));

  return <>{parts}</>;
}
