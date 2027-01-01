"use client";

import { useState } from "react";
import { MessageSquareQuote, Pencil, Plus, Trash2 } from "lucide-react";
import { adminApi, formatApiError } from "@/lib/api";
import Button from "@/components/ui/Button";
import Modal from "@/components/ui/Modal";
import Accordion from "@/components/ui/Accordion";
import { TextArea, TextInput } from "@/components/ui/Field";
import { EmptyState, Skeleton } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { useConfirm } from "@/components/ui/ConfirmDialog";

export interface FaqItem {
  _id: string;
  question: string;
  answer: string;
  displayOrder?: number;
}

interface Props {
  /** "/admin/hotels", "/admin/restaurants" or "/admin/halls". */
  basePath: string;
  ownerId: string;
  items: FaqItem[];
  loading?: boolean;
  onChanged: () => void;
  readOnly?: boolean;
}

/**
 * FAQ manager shared by all three verticals.
 *
 * Answers are shown in accordions rather than a table because they are long
 * prose — a table row would truncate the only part that matters.
 */
export default function FaqManager({
  basePath,
  ownerId,
  items,
  loading,
  onChanged,
  readOnly,
}: Props) {
  const { toastSuccess, toastError } = useToast();
  const confirm = useConfirm();

  const [open, setOpen] = useState(false);
  /** The FAQ being edited; null while adding a new one. */
  const [editing, setEditing] = useState<FaqItem | null>(null);
  const [form, setForm] = useState({ question: "", answer: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function openForm(faq: FaqItem | null) {
    setEditing(faq);
    setForm({ question: faq?.question ?? "", answer: faq?.answer ?? "" });
    setFormError(null);
    setOpen(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    const question = form.question.trim();
    const answer = form.answer.trim();
    // `required` on the inputs lets spaces through.
    if (!question || !answer) {
      setFormError("Enter both a question and an answer.");
      return;
    }

    setSaving(true);
    let res;
    if (editing) {
      // Only what changed is sent, so the rest of the FAQ is never rewritten.
      const changes = {
        ...(question !== editing.question ? { question } : {}),
        ...(answer !== editing.answer ? { answer } : {}),
      };
      if (Object.keys(changes).length === 0) {
        setSaving(false);
        setOpen(false);
        return;
      }
      res = await adminApi.put(`${basePath}/faqs/${editing._id}`, changes);
    } else {
      res = await adminApi.post(`${basePath}/${ownerId}/faqs`, { question, answer });
    }
    setSaving(false);

    if (!res.success) {
      setFormError(formatApiError(res));
      return;
    }

    toastSuccess(editing ? "FAQ updated." : "FAQ added.");
    setOpen(false);
    onChanged();
  }

  async function handleDelete(faq: FaqItem) {
    const ok = await confirm({
      title: "Delete this FAQ?",
      description: faq.question,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;

    const res = await adminApi.delete(`${basePath}/faqs/${faq._id}`);
    if (!res.success) {
      toastError(formatApiError(res));
      return;
    }
    toastSuccess("FAQ deleted.");
    onChanged();
  }

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">FAQs</h2>
          <p className="card-subtitle">
            {items.length} question{items.length === 1 ? "" : "s"} shown on the public page
          </p>
        </div>
        {!readOnly && (
          <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => openForm(null)}>
            New FAQ
          </Button>
        )}
      </div>

      <div className="card-body">
        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<MessageSquareQuote size={19} />}
            title="No FAQs yet"
            description="Answer the questions guests ask most — it cuts inbound calls."
            action={
              !readOnly && (
                <Button variant="primary" icon={<Plus size={15} />} onClick={() => openForm(null)}>
                  New FAQ
                </Button>
              )
            }
          />
        ) : (
          <div className="space-y-2">
            {items.map((faq) => (
              <Accordion key={faq._id} title={faq.question}>
                <p className="whitespace-pre-line text-base text-ink-600">{faq.answer}</p>
                {!readOnly && (
                  <div className="mt-3 flex justify-end gap-2">
                    <Button size="sm" icon={<Pencil size={13} />} onClick={() => openForm(faq)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="dangerGhost"
                      icon={<Trash2 size={13} />}
                      onClick={() => void handleDelete(faq)}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </Accordion>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? "Edit FAQ" : "New FAQ"}
        description={
          editing ? undefined : "Shown on the public property page in the order they were created."
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="faq-form" loading={saving}>
              {editing ? "Save changes" : "Add FAQ"}
            </Button>
          </>
        }
      >
        <form id="faq-form" onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-danger-100 bg-danger-50 px-3 py-2 text-sm text-danger-700">
              {formError}
            </p>
          )}
          <TextInput
            label="Question"
            required
            value={form.question}
            onChange={(e) => setForm({ ...form, question: e.target.value })}
            placeholder="What time is check-in?"
          />
          <TextArea
            label="Answer"
            required
            rows={5}
            value={form.answer}
            onChange={(e) => setForm({ ...form, answer: e.target.value })}
            hint="Best for explanations. Prices, times, capacities and facilities belong in the saved details: if an FAQ disagrees with them, the AI concierge follows the saved details."
          />
        </form>
      </Modal>
    </div>
  );
}
