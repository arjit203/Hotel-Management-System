import { GoogleGenAI, Interactions } from "@google/genai";
import { ApiError } from "../../utils/apiError.util";
import { buildSystemPrompt } from "./ai.prompt";
import { getContactPhones, runTool, toolDefinitions } from "./ai.tools";
import { ChatInput } from "./ai.validation";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
// How many times Gemini may ask for tools before it has to answer.
const MAX_TOOL_ROUNDS = 3;
const UNAVAILABLE =
  "Our AI concierge is unavailable right now. Please try again shortly, or browse the site to book directly.";
const CANNOT_HELP =
  "I'm sorry, I can't help with that one. I'm happy to answer questions about our hotel, restaurant or marriage hall.";

// Error codes Gemini returns when a safety filter blocks a message or reply.
const BLOCKED_CODES = [
  "safety",
  "jailbreak",
  "prohibited_content",
  "blocklist",
  "spii",
  "recitation",
  "language",
  "content_blocked",
];

// Created on first use, not at import: dotenv has loaded by then, and a missing
// API key fails only the chat instead of stopping the whole server from booting.
let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error("AI chat: GEMINI_API_KEY is not set.");
    throw new ApiError(503, UNAVAILABLE);
  }
  if (!client) client = new GoogleGenAI({ apiKey });
  return client;
}

/**
 * Pulls the HTTP status and error code out of an SDK error, for logging. Never
 * the raw error, which can hold request details.
 *
 * Google uses two shapes: `{ error: { code: "safety" } }`, and for a bad API key
 * `[{ error: { status, details: [{ reason: "API_KEY_INVALID" }] } }]`.
 */
function describeError(err: unknown): { status?: number; code: string } {
  const { status, body } = (err ?? {}) as { status?: number; body?: string };
  let code = err instanceof Error ? err.name : "unknown error";
  try {
    const json = JSON.parse(body ?? "");
    const error = (Array.isArray(json) ? json[0] : json).error;
    code = String(error.details?.[0]?.reason ?? error.status ?? error.code);
  } catch {
    // No JSON body (timeout, network failure): the error's name is enough.
  }
  return { status, code };
}

/** Last ten digits, so 09993542874 and +91 99935 42874 count as the same number. */
const phoneKey = (text: string) => text.replace(/\D/g, "").slice(-10);

/**
 * Swaps any phone number that is not a saved one for the saved one. The model once
 * made a number up, and a customer would have called a stranger.
 *
 * A number the customer typed themselves may be repeated.
 */
export function replaceUnknownPhones(reply: string, phones: string[], customerText: string): string {
  const known = new Set(phones.map(phoneKey));
  const typed = customerText.replace(/\D/g, "");
  return reply.replace(/\+?\d[\d\s-]{8,}\d/g, (match) => {
    const digits = match.replace(/\D/g, "");
    const isPhone = digits.length >= 10 && digits.length <= 13 && !/\d{4}-\d{2}-\d{2}/.test(match);
    if (!isPhone || known.has(phoneKey(match)) || typed.includes(phoneKey(match))) return match;
    console.error("AI reply contained an unknown phone number. Replaced it.");
    return phones[0] ?? "our front desk";
  });
}

/**
 * Sends the conversation to Gemini and returns its reply as plain text.
 *
 * Function calling works as a loop: Gemini either answers, or asks for a tool.
 * If it asks, we run the tool, add the result to the conversation and call
 * Gemini again. Gemini itself never runs anything.
 */
export async function chat({ message, history }: ChatInput): Promise<string> {
  if (process.env.AI_CHAT_ENABLED === "false") throw new ApiError(503, UNAVAILABLE);
  const ai = getClient();

  // Every request carries the recent history, because nothing is stored on
  // either side. It must start with a user turn, which trimming in the browser
  // may have cut off.
  const firstUser = history.findIndex((turn) => turn.role === "user");
  const recent = firstUser === -1 ? [] : history.slice(firstUser);
  const turns = [...recent, { role: "user" as const, content: message }];
  const steps: Interactions.Step[] = turns.map(
    (turn) => ({
      // Gemini's names for the two sides of a conversation.
      type: turn.role === "user" ? ("user_input" as const) : ("model_output" as const),
      content: [{ type: "text" as const, text: turn.content }],
    })
  );

  // A database problem here must not stop the chat: without numbers the AI gives none.
  const phones = await getContactPhones().catch(() => ({}));

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const interaction = await ai.interactions.create(
        {
          model: process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL,
          system_instruction: buildSystemPrompt(phones),
          input: steps,
          tools: toolDefinitions,
          generation_config: {
            thinking_level: "low", // short support answers don't need deep reasoning
            max_output_tokens: 2000, // includes the model's own thinking, not just the reply
            // On the last round tools are switched off, so Gemini has to answer.
            tool_choice: round < MAX_TOOL_ROUNDS ? "auto" : "none",
          },
          store: false, // don't keep the conversation on Google's servers for later turns
        },
        { timeout: 30_000, maxRetries: 1 }
      );

      const newSteps = interaction.steps ?? [];
      const calls = newSteps.flatMap((step) => (step.type === "function_call" ? [step] : []));

      if (calls.length === 0) {
        const reply = interaction.output_text?.trim();
        if (reply) {
          const customerText = turns.map((turn) => (turn.role === "user" ? turn.content : "")).join(" ");
          return replaceUnknownPhones(reply, Object.values(phones), customerText);
        }
        break;
      }

      // Gemini's own steps must go back unchanged, followed by one result per call.
      const results = await Promise.all(
        calls.map(async (call): Promise<Interactions.Step> => {
          const { result, isError } = await runTool(call.name, call.arguments);
          return {
            type: "function_result",
            name: call.name,
            call_id: call.id,
            result: [{ type: "text", text: result }],
            is_error: isError,
          };
        })
      );
      steps.push(...newSteps, ...results);
    }
  } catch (err) {
    const { status, code } = describeError(err);
    if (BLOCKED_CODES.includes(code)) return CANNOT_HELP;

    // Log the reason for us; the customer only sees a friendly message.
    console.error(`AI request failed (${status ?? "no response"}): ${code}`);
    throw new ApiError(503, UNAVAILABLE);
  }

  console.error("AI returned no text.");
  throw new ApiError(503, UNAVAILABLE);
}
