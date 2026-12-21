import { countWords, secondsForSpokenWords } from "./qa.js";
import type { FetchLike } from "./search.js";

export const FIXTURE_RUN_ID = "dry-run";
export const FIXTURE_CREATED_AT = "2026-01-01T00:00:00.000Z";

export const FIXTURE_SOURCE_URLS = [
  "https://en.wikipedia.org/wiki/Workflow",
  "https://en.wikipedia.org/wiki/Small_business",
  "https://en.wikipedia.org/wiki/Automation",
];

const WIKI_RESULTS = [
  {
    title: "Workflow",
    snippet: 'A <span class="searchmatch">workflow</span> is a repeatable sequence of tasks.',
  },
  {
    title: "Small business",
    snippet: "A small business is independently owned and operated.",
  },
];

const CALL_TO_ACTION = "Choose one weekly task and automate its first step today.";

const BODY_REST = [
  "A weekly task gets cheaper when you write the steps once and let a small script do the clicking.",
  "Start with the handoff you repeat every Monday.",
  "Name the input, the output, and the person who still makes the call.",
  "Cut any step that only copies from one box into another box.",
  "Keep the notes short enough to say out loud.",
  "This dry-run draft uses fixture pages so you can check the shape before you add a key.",
  "Read the opening, the middle, and the closing line, then decide whether the pace feels right for a busy owner.",
].join(" ");

export function fixtureDraft(topic: string): {
  topic: string;
  hook: string;
  body: string;
  callToAction: string;
  estimatedSeconds: number;
  sourceUrls: string[];
} {
  const hook = `What if ${topic} took an afternoon instead of a quarter?`;
  const body = `Here is a short spoken script about ${topic}. ${BODY_REST}`;
  const callToAction = CALL_TO_ACTION;
  const spokenWords = countWords(hook) + countWords(body) + countWords(callToAction);
  return {
    topic,
    hook,
    body,
    callToAction,
    estimatedSeconds: secondsForSpokenWords(spokenWords),
    sourceUrls: [...FIXTURE_SOURCE_URLS],
  };
}

export function fixtureModelJson(topic: string): string {
  return JSON.stringify(fixtureDraft(topic));
}

export function createDryRunFetch(topic: string): FetchLike {
  return async (input) => {
    const url = requestUrl(input);
    let host = "unknown-host";
    try {
      host = new URL(url).host;
    } catch {
      host = "unknown-host";
    }

    if (host.endsWith("wikipedia.org")) {
      return jsonResponse({
        query: { search: WIKI_RESULTS },
      });
    }

    if (host.endsWith("duckduckgo.com")) {
      return jsonResponse({
        Heading: "Automation",
        AbstractText: "Automation uses tools to carry out repeatable work.",
        AbstractURL: "https://en.wikipedia.org/wiki/Automation",
        RelatedTopics: [],
      });
    }

    if (host === "generativelanguage.googleapis.com") {
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [{ text: fixtureModelJson(topic) }],
            },
          },
        ],
      });
    }

    throw new Error(`Dry-run blocked an unexpected request to ${host}.`);
  };
}

function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
