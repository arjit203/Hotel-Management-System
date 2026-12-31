"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { adminApi, formatApiError } from "@/lib/api";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";

export interface Facility {
  name: string;
  icon?: string;
}

/**
 * Facilities list for a hotel (`amenities`) or a restaurant (`features`).
 *
 * Stored as one list on the property, so each change saves that list and nothing
 * else through the property's existing `PUT` endpoint.
 */
export default function FacilitiesPanel({
  endpoint,
  field,
  items,
  onChanged,
}: {
  /** e.g. `/admin/hotels/<id>` */
  endpoint: string;
  field: "amenities" | "features";
  items: Facility[];
  /**
   * Reloads the property. Awaited before another edit is allowed: every save sends
   * the whole list, so editing the old copy would undo the change just made.
   */
  onChanged: () => Promise<void>;
}) {
  const { toastSuccess, toastError } = useToast();
  const confirm = useConfirm();

  const [open, setOpen] = useState(false);
  /** Position in the list being edited; null while adding. */
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function openForm(index: number | null) {
    setEditing(index);
    setName(index === null ? "" : items[index].name);
    setFormError(null);
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const value = name.trim();
    if (!value) {
      setFormError("Enter a name for this facility.");
      return;
    }
    if (items.some((item, i) => i !== editing && item.name.trim().toLowerCase() === value.toLowerCase())) {
      setFormError(`“${value}” is already in the list.`);
      return;
    }

    const next =
      editing === null
        ? [...items, { name: value }]
        : items.map((item, i) => (i === editing ? { ...item, name: value } : item));

    setSaving(true);
    const res = await adminApi.put(endpoint, { [field]: next });
    if (!res.success) {
      setSaving(false);
      setFormError(formatApiError(res));
      return;
    }
    toastSuccess(editing === null ? `${value} added.` : `${value} updated.`);
    await onChanged();
    setSaving(false);
    setOpen(false);
  }

  async function handleRemove(index: number) {
    const item = items[index];
    const ok = await confirm({
      title: `Remove ${item.name}?`,
      description: "It disappears from the public site and the AI concierge. You can add it again later.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;

    setSaving(true);
    const res = await adminApi.put(endpoint, { [field]: items.filter((_, i) => i !== index) });
    if (res.success) {
      toastSuccess(`${item.name} removed.`);
      await onChanged();
    } else {
      toastError(formatApiError(res));
    }
    setSaving(false);
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">Facilities</h2>
        <Button size="sm" icon={<Plus size={14} />} disabled={saving} onClick={() => openForm(null)}>
          Add facility
        </Button>
      </div>
      {items.length === 0 ? (
        <div className="card-body">
          <p className="text-base text-ink-500">
            No facilities listed. Add only what guests can really use: the website and the AI concierge
            present this list as confirmed.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {items.map((item, index) => (
            <li key={`${item.name}-${index}`} className="flex items-center justify-between gap-2 px-5 py-1.5">
              <span className="min-w-0 break-words text-sm text-ink-800">{item.name}</span>
              <span className="flex shrink-0">
                <button
                  type="button"
                  className="btn-icon disabled:opacity-40"
                  disabled={saving}
                  aria-label={`Edit ${item.name}`}
                  onClick={() => openForm(index)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="btn-icon disabled:opacity-40"
                  disabled={saving}
                  aria-label={`Remove ${item.name}`}
                  onClick={() => void handleRemove(index)}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing === null ? "Add facility" : "Edit facility"}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="facility-form" loading={saving}>
              {editing === null ? "Add facility" : "Save changes"}
            </Button>
          </>
        }
      >
        <form id="facility-form" onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
              {formError}
            </p>
          )}
          <TextInput
            label="Facility name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            hint="As guests should read it."
          />
        </form>
      </Modal>
    </div>
  );
}
