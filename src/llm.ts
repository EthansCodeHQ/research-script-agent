import { QA_RULES } from "./qa.js";
import {
  ScriptDraftSchema,
  formatZodError,
  type ScriptDraft,
  type SearchSource,
} from "./schema.js";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Gemini client. Callers depend on generateScript() and ScriptDraft.
 * Replacing the provider later means changing this file.
 */
export async function generateScript(input: {
  topic: string;
  sources: SearchSource[];
  apiKey?: string;
  model?: string;
  fetchImpl?: FetchLike;
}): Promise<ScriptDraft> {
  const topic = input.topic.trim();
  if (!topic) {
    throw new Error("Topic is empty.");
  }
  if (input.sources.length === 0) {
    throw new Error("Cannot draft a script without sources.");
  }

  const model = (input.model ?? process.env.GEMINI_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const apiKey = (input.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing. Add it to .env (see .env.example).");
  }

  const fetchImpl = input.fetchImpl ?? fetch;
  const url = `${ENDPOINT}/${encodeURIComponent(model)}:generateContent`;
  const response = await request(
    fetchImpl,
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: buildPrompt(topic, input.sources) }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(60_000),
    },
    "Gemini request",
  );

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Gemini request failed (${response.status}): ${summarizeApiError(raw)}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("Gemini response was not valid JSON.");
  }
  return scriptDraftFromModelText(readCandidateText(payload));
}

export function scriptDraftFromModelText(text: string): ScriptDraft {
  let parsed: unknown;
  try {
    parsed = parseJsonObject(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Model response was not valid JSON: ${reason}`);
  }

  const result = ScriptDraftSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Script draft failed validation: ${formatZodError(result.error)}`);
  }
  return result.data;
}

function parseJsonObject(text: string): unknown {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(unfenced);
  } catch (error) {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unfenced.slice(start, end + 1));
      } catch {
        // Use the original parse error below.
      }
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(reason);
  }
}

function buildPrompt(topic: string, sources: SearchSource[]): string {
  const notes = sources.map((source) => `- ${source.title}: ${source.url} - ${source.snippet}`);
  return [
    `Write a short spoken script about this topic: ${topic}`,
    "",
    "Use the research notes below. Cite only URLs from this list.",
    ...notes,
    "",
    "Return a JSON object with exactly these keys:",
    "- topic: string, the topic above",
    `- hook: string, ${QA_RULES.hookWords.min}-${QA_RULES.hookWords.max} words, with no TODO or Lorem ipsum`,
    `- body: string, ${QA_RULES.bodyWords.min}-${QA_RULES.bodyWords.max} words`,
    `- callToAction: string, ${QA_RULES.callToActionWords.min}-${QA_RULES.callToActionWords.max} words`,
    `- estimatedSeconds: integer from ${QA_RULES.seconds.min} to ${QA_RULES.seconds.max}, about ${QA_RULES.targetWordsPerSecond} spoken words per second across the hook, body, and call to action`,
    "- sourceUrls: array of one or more https URLs copied from the list above, with no duplicates",
  ].join("\n");
}

function readCandidateText(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    throw new Error("Gemini response was not a JSON object.");
  }

  const record = payload as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    promptFeedback?: { blockReason?: string };
    error?: { message?: string };
  };

  if (record.error?.message) {
    throw new Error(`Gemini request failed: ${record.error.message}`);
  }

  const parts = record.candidates?.[0]?.content?.parts;
  const text = parts?.map((part) => part.text ?? "").join("").trim();
  if (!text) {
    const block = record.promptFeedback?.blockReason;
    throw new Error(
      block
        ? `Gemini blocked the prompt (${block}).`
        : "Gemini response did not include any text.",
    );
  }
  return text;
}

function summarizeApiError(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message.slice(0, 400);
  } catch {
    // The body is not JSON.
  }
  return raw.replace(/\s+/g, " ").slice(0, 400);
}

async function request(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  label: string,
): Promise<Response> {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${label} failed: ${reason}`);
  }
}
