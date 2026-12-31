"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ConciergeBell, RotateCcw, SendHorizontal, X } from "lucide-react";
import Alert from "@/components/ui/Alert";
import { DURATION, EASE_LUXE } from "@/components/motion/variants";
import { MAX_MESSAGE_LENGTH, sendChatMessage, type ChatMessage } from "@/lib/chat";
import ChatText from "./ChatText";

/**
 * AI concierge chat, mounted once in the root layout so the conversation
 * survives moving between pages.
 *
 * It is presentation only: every answer comes from `POST /ai/chat`, which does
 * the AI call and the live-data lookups on the server.
 */

const STORAGE_KEY = "7v-concierge-chat";

const SUGGESTIONS = [
  "What rooms are available?",
  "What are the room prices?",
  "What facilities do you provide?",
  "Show me the restaurant menu.",
  "Tell me about marriage hall packages.",
];

const isPhone = () => window.matchMedia("(max-width: 639px)").matches;

export default function AiConcierge() {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  // Nothing should compete with, or cover, the booking and payment form. The
  // conversation is kept and comes back on the next page.
  const hidden = pathname === "/hotel/booking";

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  // State updates are async, so a fast double click could otherwise send twice.
  const busy = useRef(false);

  // Kept for this browser tab only, so a page reload doesn't lose the chat.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "null");
      if (Array.isArray(saved?.messages)) {
        const list: ChatMessage[] = saved.messages;
        // A reload mid-request leaves a question without an answer: offer a retry.
        setMessages(
          list.map((m, i) => (i === list.length - 1 && m.role === "user" ? { ...m, failed: true } : m))
        );
        setOpen(saved.open === true && !isPhone());
      }
    } catch {
      // Storage blocked or unreadable: start with an empty chat.
    }
    setRestored(true);
  }, []);

  useEffect(() => {
    if (!restored) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ messages, open }));
    } catch {
      // Storage blocked: the chat still works until the page is reloaded.
    }
  }, [messages, open, restored]);

  // Keep the latest message in view. A reply taller than the window is shown from
  // its first line (scrollTo stops at the bottom, so short ones just end there).
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    const isReply = messages[messages.length - 1]?.role === "assistant";
    const lastBubble = list.lastElementChild as HTMLElement | null;
    const top = isReply && lastBubble ? lastBubble.offsetTop - 16 : list.scrollHeight;
    list.scrollTo({ top, behavior: reduceMotion ? "auto" : "smooth" });
  }, [messages, sending, open, reduceMotion]);

  // Grow the input with its text, up to the max-height set in its class.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight + 2}px`; // + borders
  }, [draft, open]);

  const close = useCallback(() => {
    setOpen(false);
    // The launcher is re-mounted by this update, so focus it on the next frame.
    requestAnimationFrame(() => launcherRef.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    if (!open || hidden) return;
    // On a phone this would pop the keyboard up over the suggestions.
    if (!isPhone()) inputRef.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);

    // Full screen on phones, so the page behind shouldn't scroll.
    const previousOverflow = document.body.style.overflow;
    if (isPhone()) document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, hidden, close]);

  /** Sends `question`, which must already be the last message on screen. */
  async function ask(question: ChatMessage, earlier: ChatMessage[]) {
    busy.current = true;
    setSending(true);
    setError("");
    const result = await sendChatMessage(question.content, earlier);
    if (result.ok) {
      const reply: ChatMessage = { id: `${question.id}-reply`, role: "assistant", content: result.reply };
      setMessages([...earlier, question, reply]);
    } else {
      setMessages([...earlier, { ...question, failed: true }]);
      setError(result.error);
    }
    setSending(false);
    busy.current = false;
  }

  function send(text: string) {
    const content = text.trim();
    if (!content || busy.current) return;
    const question: ChatMessage = { id: String(Date.now()), role: "user", content };
    setMessages([...messages, question]);
    setDraft("");
    void ask(question, messages);
  }

  function retry() {
    const last = messages[messages.length - 1];
    if (!last?.failed || busy.current) return;
    const question = { ...last, failed: false };
    const earlier = messages.slice(0, -1);
    setMessages([...earlier, question]);
    void ask(question, earlier);
  }

  if (hidden) return null;

  const lastFailed = !sending && messages[messages.length - 1]?.failed;
  // The Marriage Hall pages have their own floating bar in this corner.
  const launcherOffset = pathname.startsWith("/marriage-hall") ? "bottom-24" : "bottom-5 sm:bottom-6";
  const rise = reduceMotion ? { opacity: 0 } : { opacity: 0, y: 24 };

  return (
    <div className="no-print">
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open the 7 Vachan AI Concierge chat"
          className={`fixed right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full border border-gold/50
                      bg-ink text-gold-light shadow-lift transition-all duration-400 ease-luxe hover:bg-gold
                      hover:text-ink active:scale-[0.98] sm:right-6 ${launcherOffset}`}
        >
          <ConciergeBell size={22} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}

      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label="7 Vachan AI Concierge"
            initial={rise}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={rise}
            transition={{ duration: DURATION.fast, ease: EASE_LUXE }}
            // Above the header (z-50) because it fills the screen on phones, and
            // below the menu drawer (z-70) and lightboxes (z-100).
            className="fixed inset-0 z-[65] flex h-dvh flex-col overflow-hidden bg-cream sm:inset-auto sm:bottom-6
                       sm:right-6 sm:h-[min(40rem,calc(100dvh-3rem))] sm:w-[25rem] sm:rounded-luxe sm:border
                       sm:border-ink/10 sm:shadow-lift"
          >
            <header className="flex items-center gap-3 bg-ink px-5 py-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gold/40 text-gold-light">
                <ConciergeBell size={18} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-xl leading-tight text-cream">
                  7 <span className="text-gold">Vachan</span> Concierge
                </h2>
                <p className="text-xs text-cream/70">AI assistant</p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close chat"
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-cream transition-colors duration-300 hover:text-gold"
              >
                <X size={20} strokeWidth={1.5} />
              </button>
            </header>

            <div
              ref={listRef}
              role="log"
              aria-label="Conversation"
              aria-busy={sending}
              tabIndex={0}
              className="relative flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5"
            >
              <Bubble role="assistant">
                Welcome to 7 Vachan. I&apos;m your AI concierge. Ask me about our rooms, restaurant or marriage
                hall, in English or Hindi.
              </Bubble>

              {messages.length === 0 && (
                <div className="flex flex-col items-start gap-2" role="group" aria-label="Suggested questions">
                  {SUGGESTIONS.map((question) => (
                    <button
                      key={question}
                      type="button"
                      onClick={() => send(question)}
                      className="rounded-full border border-gold/40 px-4 py-2 text-left text-sm text-ink
                                 transition-colors duration-300 hover:border-gold hover:bg-gold/10"
                    >
                      {question}
                    </button>
                  ))}
                </div>
              )}

              {messages.map((message) => (
                <Bubble key={message.id} role={message.role}>
                  {message.role === "assistant" ? (
                    <ChatText
                      text={message.content}
                      pathname={pathname}
                      onNavigate={() => isPhone() && setOpen(false)}
                    />
                  ) : (
                    message.content
                  )}
                </Bubble>
              ))}

              {sending && <TypingIndicator />}

              {lastFailed && (
                <div className="space-y-3">
                  <Alert>{error || "This message didn't get a reply."}</Alert>
                  <button
                    type="button"
                    onClick={retry}
                    className="inline-flex min-h-[2.75rem] items-center gap-2 rounded-full border border-ink/15 px-5 text-sm
                               font-medium text-ink transition-colors duration-300 hover:border-gold hover:bg-gold/10"
                  >
                    <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
                    Try again
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
              className="border-t border-ink/[0.07] bg-white px-4 pb-3 pt-3"
            >
              <div className="flex items-end gap-2">
                <label htmlFor="concierge-message" className="sr-only">
                  Your message
                </label>
                <textarea
                  id="concierge-message"
                  ref={inputRef}
                  rows={1}
                  value={draft}
                  maxLength={MAX_MESSAGE_LENGTH}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // isComposing: Enter is choosing a word in a Hindi keyboard, not sending.
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send(draft);
                    }
                  }}
                  placeholder="Ask about rooms, dining or events"
                  // 16px on phones: iOS zooms the page in on any smaller input.
                  className="field max-h-32 resize-none !py-2.5 max-sm:!text-[16px]"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  aria-label="Send message"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink text-cream
                             transition-colors duration-300 hover:bg-gold hover:text-ink disabled:opacity-40
                             disabled:hover:bg-ink disabled:hover:text-cream"
                >
                  <SendHorizontal size={18} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
              <p className="mt-2 text-xs text-warm-500">
                AI can make mistakes. Please don&apos;t share personal or payment details.
              </p>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}

function Bubble({ role, children }: { role: ChatMessage["role"]; children: React.ReactNode }) {
  const mine = role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap break-words px-4 py-3 text-base font-normal leading-relaxed ${
          mine
            ? "rounded-luxe rounded-br-lg bg-ink text-cream"
            : "rounded-luxe rounded-bl-lg border border-ink/[0.07] bg-white text-ink"
        }`}
      >
        <span className="sr-only">{mine ? "You: " : "Concierge: "}</span>
        {children}
      </div>
    </div>
  );
}

/** Three pulsing dots; after a few seconds, a line so a slow reply isn't mistaken for a stuck one. */
function TypingIndicator() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div>
      <div className="inline-flex items-center gap-1.5 rounded-luxe rounded-bl-lg border border-ink/[0.07] bg-white px-4 py-4">
        <span className="sr-only">Concierge is typing</span>
        {[0, 200, 400].map((delay) => (
          <span
            key={delay}
            aria-hidden="true"
            style={{ animationDelay: `${delay}ms` }}
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold"
          />
        ))}
      </div>
      {slow && <p className="mt-2 text-sm text-warm-500">Still working on it. This can take up to a minute.</p>}
    </div>
  );
}
