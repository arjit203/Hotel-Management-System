"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { adminApi, formatApiError } from "@/lib/api";
import { timeSlotLabel } from "@/lib/format";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import WarningNote from "@/components/ui/WarningNote";
import { TextInput, Toggle } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";

export interface ServiceHours {
  /** 0 = Sunday, as in JavaScript dates. */
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
  isClosed?: boolean;
  label?: string;
}

interface DayForm {
  open: boolean;
  openTime: string;
  closeTime: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Monday first, the order the public site uses. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

// "HH:MM" strings compare correctly as text.
const LATEST_AFTER_MIDNIGHT = "05:00";

/** 12:00 to 00:30 is a late night, not a mistake. 20:00 to 11:00 is a mistake. */
const closesAfterMidnight = (day: DayForm) =>
  day.closeTime < day.openTime && day.closeTime <= LATEST_AFTER_MIDNIGHT;

const isWithin = (time: string, day: DayForm) =>
  closesAfterMidnight(day)
    ? time >= day.openTime || time < day.closeTime
    : time >= day.openTime && time < day.closeTime;

function toForm(hours: ServiceHours[]): Record<number, DayForm> {
  return Object.fromEntries(
    WEEK.map((day) => {
      const saved = hours.find((h) => h.dayOfWeek === day);
      // Equal times are what a closed day without known hours is stored with.
      const known = saved && saved.openTime !== saved.closeTime;
      return [
        day,
        {
          open: saved ? !saved.isClosed : true,
          openTime: known ? saved.openTime : "",
          closeTime: known ? saved.closeTime : "",
        },
      ];
    })
  );
}

/** `isSet`: the day already has a saved row, so blank times would silently drop it. */
function dayError(day: DayForm, isSet: boolean): string | null {
  if (!day.open) return null;
  if (!day.openTime && !day.closeTime) {
    return isSet ? "Enter both times, or switch the day off." : null;
  }
  if (!day.openTime || !day.closeTime) return "Enter both times.";
  if (day.closeTime === day.openTime) return "Opening and closing time cannot be the same.";
  if (day.closeTime < day.openTime && !closesAfterMidnight(day)) {
    return "Closing time must be after opening time.";
  }
  return null;
}

/**
 * The restaurant's week: open with times, or closed, for each day.
 *
 * How the booking code uses it (reservation.service.ts): a closed day refuses every
 * table booking, while the times are display only. Bookable times come from the
 * separate reservation slots, so slots outside the hours get a warning here.
 */
export default function OpeningHoursPanel({
  restaurantId,
  hours,
  slots,
  onChanged,
}: {
  restaurantId: string;
  hours: ServiceHours[];
  slots: string[];
  /**
   * Reloads the property. Awaited before another edit is allowed: every save sends
   * the whole list, so editing the old copy would undo the change just made.
   */
  onChanged: () => Promise<void>;
}) {
  const { toastSuccess } = useToast();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<Record<number, DayForm>>(() => toForm(hours));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function openForm() {
    setDays(toForm(hours));
    setShowErrors(false);
    setFormError(null);
    setOpen(true);
  }

  const errorFor = (day: number) =>
    dayError(
      days[day],
      hours.some((h) => h.dayOfWeek === day)
    );

  const update = (day: number, change: Partial<DayForm>) =>
    setDays((prev) => ({ ...prev, [day]: { ...prev[day], ...change } }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setShowErrors(true);
    if (WEEK.some((day) => errorFor(day))) {
      setFormError("Some days need attention. Check the times marked below.");
      return;
    }

    const serviceHours = WEEK.flatMap((day) => {
      const form = days[day];
      // A second row for the same day (split lunch and dinner) isn't editable here, so keep it.
      const [saved, ...others] = hours.filter((h) => h.dayOfWeek === day);
      // An open day with no times has not been filled in yet: leave it out, as before.
      if (form.open && !form.openTime) return others;
      return [
        {
          ...saved,
          dayOfWeek: day,
          // The API needs times even for a closed day. They are never shown.
          openTime: form.openTime || "00:00",
          closeTime: form.closeTime || "00:00",
          isClosed: !form.open,
        },
        ...others,
      ];
    });

    setSaving(true);
    const res = await adminApi.put(`/admin/restaurants/${restaurantId}`, { serviceHours });
    if (!res.success) {
      setSaving(false);
      setFormError(formatApiError(res));
      return;
    }
    toastSuccess("Opening hours saved.");
    await onChanged();
    setSaving(false);
    setOpen(false);
  }

  const closedDays = WEEK.filter((day) => !days[day].open).map((day) => DAY_NAMES[day]);
  const slotIssues = WEEK.flatMap((day) => {
    const form = days[day];
    if (!form.open || !form.openTime || !form.closeTime || errorFor(day)) return [];
    const outside = slots.filter((slot) => !isWithin(slot, form));
    return outside.length > 0 ? [`${DAY_NAMES[day]}: ${outside.map(timeSlotLabel).join(", ")}`] : [];
  });

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">Opening hours</h2>
        <Button size="sm" icon={<Pencil size={14} />} disabled={saving} onClick={openForm}>
          Edit hours
        </Button>
      </div>
      <dl className="divide-y divide-line-subtle">
        {WEEK.map((day) => {
          const saved = hours.find((h) => h.dayOfWeek === day);
          return (
            <div key={day} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
              <dt className="font-medium text-ink-600">{DAY_NAMES[day]}</dt>
              <dd className={saved && !saved.isClosed ? "tabular-nums text-ink-800" : "text-ink-500"}>
                {!saved
                  ? "Not set"
                  : saved.isClosed
                    ? "Closed"
                    : `${timeSlotLabel(saved.openTime)} – ${timeSlotLabel(saved.closeTime)}`}
              </dd>
            </div>
          );
        })}
      </dl>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Edit opening hours"
        description="Shown on the restaurant pages and by the AI concierge."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="opening-hours-form" loading={saving}>
              Save hours
            </Button>
          </>
        }
      >
        {/* noValidate: the messages below say which day is wrong; the browser's would not. */}
        <form id="opening-hours-form" noValidate onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
              {formError}
            </p>
          )}

          {closedDays.length > 0 && (
            <WarningNote>
              <p>
                Table bookings will be rejected on: <strong>{closedDays.join(", ")}</strong>. Reservations
                guests have already made for {closedDays.length === 1 ? "that day" : "those days"} are not
                cancelled, so contact them yourself.
              </p>
            </WarningNote>
          )}
          {slotIssues.length > 0 && (
            <WarningNote>
              <p>
                Guests can still book these times outside the opening hours. Opening hours do not limit
                bookings; change “Bookable time slots” in the restaurant form to stop them.
              </p>
              {slotIssues.map((issue) => (
                <p key={issue}>{issue}</p>
              ))}
            </WarningNote>
          )}

          <ul className="divide-y divide-line-subtle">
            {WEEK.map((day) => {
              const form = days[day];
              const error = showErrors ? errorFor(day) : null;
              const name = DAY_NAMES[day];
              return (
                <li
                  key={day}
                  className="grid items-start gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_9rem] sm:gap-4"
                >
                  <Toggle
                    checked={form.open}
                    onChange={(value) => update(day, { open: value })}
                    label={name}
                    description={
                      !form.open
                        ? "Closed"
                        : closesAfterMidnight(form) && form.closeTime
                          ? "Open, closes after midnight"
                          : "Open"
                    }
                  />
                  {form.open && (
                    <>
                      <TextInput
                        label="Opens"
                        type="time"
                        aria-label={`${name} opening time`}
                        value={form.openTime}
                        onChange={(e) => update(day, { openTime: e.target.value })}
                        error={error ?? undefined}
                      />
                      <TextInput
                        label="Closes"
                        type="time"
                        aria-label={`${name} closing time`}
                        value={form.closeTime}
                        onChange={(e) => update(day, { closeTime: e.target.value })}
                      />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </form>
      </Modal>
    </div>
  );
}
