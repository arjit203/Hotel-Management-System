import { Metadata } from "next";
import { BedDouble, Clock, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { getTheHotel } from "@/lib/hotel";
import { getSettings, str } from "@/lib/settings";
import MapPlaceholder from "@/components/MapPlaceholder";
import ContactForm from "@/components/ContactForm";
import PageHeader from "@/components/PageHeader";
import Reveal from "@/components/motion/Reveal";
import PropertyUnavailable from "@/components/PropertyUnavailable";

export const metadata: Metadata = {
  title: "Contact Us",
  description: "Get in touch with 7 Vachan — phone, email and location.",
  alternates: { canonical: "/hotel/contact" },
};

export default async function ContactPage() {
  const data = await getTheHotel();
  // Not `notFound()`. The loader returns null both when the property does
  // not exist and when the API is simply unreachable, and a 404 during a
  // backend restart tells guests — and search engines — the page is gone.
  if (!data) {
    return (
      <PropertyUnavailable
        retryHref="/hotel/contact"
        icon={BedDouble}
      />
    );
  }

  const { hotel } = data;
  const settings = await getSettings();
  const receptionHours = str(settings, "contact", "openingHours");
  const whatsappNumber = (
    str(settings, "contact", "whatsapp") ||
    process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ||
    ""
  ).replace(/\D/g, "");

  return (
    <main>
      <div className="container-luxe pb-24 pt-16 sm:pt-20">
        <PageHeader
          eyebrow="Get In Touch"
          title="Contact Us"
          lead="Call, email or send us a message — whichever suits you."
          crumbs={[{ label: "Home", href: "/" }, { label: "Hotel", href: "/hotel" }, { label: "Contact" }]}
        />

        <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16">
          {/* ── Details ── */}
          <div className="lg:col-span-5">
            <Reveal>
              <ul className="divide-y divide-ink/[0.07]">
                <li className="flex items-start gap-4 py-5 first:pt-0">
                  <MapPin size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-gold" />
                  <div>
                    <p className="text-xs font-medium uppercase tracking-luxe text-warm-400">Address</p>
                    <p className="mt-1.5 font-light text-ink/80">{hotel.address}</p>
                  </div>
                </li>
                <li className="py-5">
                  <a href={`tel:${hotel.contactPhone}`} className="group flex items-start gap-4">
                    <Phone size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-gold" />
                    <div>
                      <p className="text-xs font-medium uppercase tracking-luxe text-warm-400">Telephone</p>
                      <p className="mt-1.5 font-light text-ink/80 transition-colors group-hover:text-gold">
                        {hotel.contactPhone}
                      </p>
                    </div>
                  </a>
                </li>
                <li className="py-5">
                  <a href={`mailto:${hotel.contactEmail}`} className="group flex items-start gap-4">
                    <Mail size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-gold" />
                    <div>
                      <p className="text-xs font-medium uppercase tracking-luxe text-warm-400">Email</p>
                      <p className="mt-1.5 break-all font-light text-ink/80 transition-colors group-hover:text-gold">
                        {hotel.contactEmail}
                      </p>
                    </div>
                  </a>
                </li>
                {receptionHours && (
                  <li className="flex items-start gap-4 py-5">
                    <Clock size={17} strokeWidth={1.5} className="mt-0.5 shrink-0 text-gold" />
                    <div>
                      <p className="text-xs font-medium uppercase tracking-luxe text-warm-400">Reception</p>
                      <p className="mt-1.5 font-light text-ink/80">{receptionHours}</p>
                    </div>
                  </li>
                )}
              </ul>

              {whatsappNumber && (
                <a
                  href={`https://wa.me/${whatsappNumber}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-outline group mt-8"
                >
                  <MessageCircle size={15} /> Chat On WhatsApp
                </a>
              )}
            </Reveal>
          </div>

          {/* ── Form ── */}
          <div className="lg:col-span-7">
            <Reveal direction="left" delay={0.1}>
              <ContactForm whatsappNumber={whatsappNumber} email={hotel.contactEmail} />
            </Reveal>
          </div>
        </div>

        {/* ── Location ── */}
        <Reveal delay={0.1} className="mt-20">
          <MapPlaceholder address={hotel.address} />
        </Reveal>
      </div>
    </main>
  );
}
