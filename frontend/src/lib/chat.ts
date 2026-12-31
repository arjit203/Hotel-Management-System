import { api } from "@/lib/api";

/**
 * Client for the AI concierge (`POST /ai/chat`).
 *
 * The backend stores nothing, so each request carries the recent conversation.
 * The limits mirror `chatSchema` in backend/src/modules/ai/ai.validation.ts.
 */
export const MAX_MESSAGE_LENGTH = 500;
const MAX_HISTORY_ITEMS = 10;
const MAX_HISTORY_CHARS = 4000;

// Long on purpose: the free API host can take up to a minute to wake up.
const TIMEOUT_MS = 90_000;

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** A customer message that never got a reply. Shown with a retry option. */
  failed?: boolean;
}

export type ChatResult = { ok: true; reply: string } | { ok: false; error: string };

export async function sendChatMessage(message: string, earlier: ChatMessage[]): Promise<ChatResult> {
  const history = earlier
    .filter((m) => !m.failed)
    .slice(-MAX_HISTORY_ITEMS)
    .map(({ role, content }) => ({ role, content: content.slice(0, MAX_HISTORY_CHARS) }));

  // `api` never throws: network failures, 429 and 503 all come back as
  // `success: false` with a message already written for customers.
  const res = await api.post<{ reply: string }>(
    "/ai/chat",
    { message, history },
    { signal: AbortSignal.timeout(TIMEOUT_MS) }
  );

  const reply = res.data?.reply;
  if (res.success && typeof reply === "string" && reply.trim()) {
    return { ok: true, reply: reply.trim() };
  }
  return {
    ok: false,
    error:
      res.errors?.[0]?.message ||
      (!res.success && res.message) ||
      "We couldn't get a reply just now. Please try again.",
  };
}
