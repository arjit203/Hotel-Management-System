"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { adminApi, formatApiError } from "@/lib/api";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import WarningNote from "@/components/ui/WarningNote";
import { TextArea, TextInput } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";

export interface HallSpace {
  label: string;
  seated: number;
  floating: number;
  description?: string;
}

interface VenueCapacity {
  seated: number;
  floating: number;
}

const EMPTY = { label: "", seated: "", floating: "", description: "" };

const count = (n: number) => n.toLocaleString("en-IN");

/**
 * Why a space doesn't fit inside the venue-wide capacity, or null if it does.
 *
 * Only ever shown as a warning. The two are separate facts the owner enters, and
 * the API accepts any combination.
 */
export function spaceCapacityIssue(
  space: { seated: number; floating: number },
  venue: VenueCapacity
): string | null {
  const over: string[] = [];
  if (space.seated > venue.seated) {
    over.push(`${count(space.seated)} seated (venue: ${count(venue.seated)})`);
  }
  if (space.floating > venue.floating) {
    over.push(`${count(space.floating)} floating (venue: ${count(venue.floating)})`);
  }
  return over.length > 0 ? over.join(" and ") : null;
}

/**
 * The venue's individual spaces: hall, lawn, terrace.
 *
 * They are stored as one list on the hall, so every change saves the whole list
 * through the same `PUT /admin/halls/:id` the venue form uses.
 */
export default function SpacesPanel({
  hallId,
  spaces,
  venue,
  onChanged,
}: {
  hallId: string;
  spaces: HallSpace[];
  venue: VenueCapacity;
  /**
   * Reloads the hall. Awaited before another edit is allowed: every save sends the
   * whole list, so editing the old copy would undo the change just made.
   */
  onChanged: () => Promise<void>;
}) {
  const { toastSuccess, toastError } = useToast();
  const confirm = useConfirm();

  const [open, setOpen] = useState(false);
  /** Position in the list being edited; null while adding. */
  const [editing, setEditing] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function openForm(index: number | null) {
    const space = index === null ? null : spaces[index];
    setEditing(index);
    setForm(
      space
        ? {
            label: space.label,
            seated: String(space.seated),
            floating: String(space.floating),
            description: space.description ?? "",
          }
        : EMPTY
    );
    setFormError(null);
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const label = form.label.trim();
    if (!label) {
      setFormError("Enter a name for this space.");
      return;
    }
    const duplicate = spaces.some(
      (s, i) => i !== editing && s.label.trim().toLowerCase() === label.toLowerCase()
    );
    if (duplicate) {
      setFormError(`There is already a space called “${label}”.`);
      return;
    }

    const space: HallSpace = {
      label,
      seated: Number(form.seated),
      floating: Number(form.floating),
      ...(form.description.trim() ? { description: form.description.trim() } : {}),
    };
    const next = editing === null ? [...spaces, space] : spaces.map((s, i) => (i === editing ? space : s));

    setSaving(true);
    const res = await adminApi.put(`/admin/halls/${hallId}`, { spaces: next });
    if (!res.success) {
      setSaving(false);
      setFormError(formatApiError(res));
      return;
    }
    toastSuccess(editing === null ? `${label} added.` : `${label} updated.`);
    await onChanged();
    setSaving(false);
    setOpen(false);
  }

  async function handleRemove(index: number) {
    const { label } = spaces[index];
    const ok = await confirm({
      title: `Remove ${label}?`,
      description: "It disappears from the public site and the AI concierge. This cannot be undone.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;

    setSaving(true);
    const res = await adminApi.put(`/admin/halls/${hallId}`, {
      spaces: spaces.filter((_, i) => i !== index),
    });
    if (res.success) {
      toastSuccess(`${label} removed.`);
      await onChanged();
    } else {
      toastError(formatApiError(res));
    }
    setSaving(false);
  }

  const formIssue = spaceCapacityIssue(
    { seated: Number(form.seated) || 0, floating: Number(form.floating) || 0 },
    venue
  );

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">Spaces</h2>
        <Button size="sm" icon={<Plus size={14} />} disabled={saving} onClick={() => openForm(null)}>
          Add space
        </Button>
      </div>
      <div className="card-body">
        {spaces.length === 0 ? (
          <p className="text-base text-ink-500">
            No individual spaces recorded. The public page falls back to the venue-wide capacity.
          </p>
        ) : (
          <ul className="space-y-3">
            {spaces.map((space, index) => {
              const issue = spaceCapacityIssue(space, venue);
              return (
                <li key={`${space.label}-${index}`} className="rounded-lg border border-line p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-base font-medium text-ink-800">{space.label}</p>
                      <p className="mt-0.5 text-sm text-ink-500">
                        {count(space.seated)} seated · {count(space.floating)} floating
                      </p>
                    </div>
                    <div className="flex shrink-0">
                      <button
                        type="button"
                        className="btn-icon disabled:opacity-40"
                        disabled={saving}
                        aria-label={`Edit ${space.label}`}
                        onClick={() => openForm(index)}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon disabled:opacity-40"
                        disabled={saving}
                        aria-label={`Remove ${space.label}`}
                        onClick={() => void handleRemove(index)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {space.description && (
                    <p className="mt-1.5 text-sm text-ink-600">{space.description}</p>
                  )}
                  {issue && (
                    <div className="mt-2.5">
                      <WarningNote>
                        <p>More than the whole venue: {issue}.</p>
                      </WarningNote>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing === null ? "Add space" : "Edit space"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="hall-space-form" loading={saving}>
              {editing === null ? "Add space" : "Save changes"}
            </Button>
          </>
        }
      >
        <form id="hall-space-form" onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
              {formError}
            </p>
          )}
          <TextInput
            label="Space name"
            required
            value={form.label}
            onChange={(e) => setForm({ ...form, label: e.target.value })}
            hint="Hall, lawn, terrace — whatever guests would call it."
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput
              label="Seated"
              type="number"
              min={0}
              required
              value={form.seated}
              onChange={(e) => setForm({ ...form, seated: e.target.value })}
            />
            <TextInput
              label="Floating"
              type="number"
              min={0}
              required
              value={form.floating}
              onChange={(e) => setForm({ ...form, floating: e.target.value })}
            />
          </div>
          {formIssue && (
            <WarningNote>
              <p>
                This space holds more than the whole venue: {formIssue}. You can still save it, but check
                which number is right: guests and the AI concierge see both.
              </p>
            </WarningNote>
          )}
          <TextArea
            label="Description"
            rows={3}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </form>
      </Modal>
    </div>
  );
}
