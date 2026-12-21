import assert from "node:assert/strict";
import test from "node:test";
import { generateScript, scriptDraftFromModelText } from "../src/llm.js";
import type { FetchLike } from "../src/search.js";

const source = {
  title: "Small business",
  url: "https://en.wikipedia.org/wiki/Small_business",
  snippet: "A small business is independently owned.",
};

const draft = {
  topic: "AI automation for small businesses",
  hook: "Start with one weekly task.",
  body: "Write the steps down, then let a script do the clicking.",
  callToAction: "Automate the first step today.",
  estimatedSeconds: 35,
  sourceUrls: [source.url],
};

test("generateScript asks Gemini for JSON and validates the draft", async () => {
  const seen: { url?: string; body?: unknown; apiKey?: string | null } = {};
  const fetchImpl: FetchLike = async (input, init) => {
    seen.url = String(input);
    seen.body = JSON.parse(String(init?.body));
    seen.apiKey = new Headers(init?.headers).get("x-goog-api-key");
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(draft) }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const result = await generateScript({
    topic: draft.topic,
    sources: [source],
    apiKey: "test-key",
    model: "gemini-3.5-flash-lite",
    fetchImpl,
  });

  assert.equal(seen.apiKey, "test-key");
  assert.match(seen.url ?? "", /\/models\/gemini-3\.5-flash-lite:generateContent$/);
  const body = seen.body as {
    generationConfig?: { responseMimeType?: string };
    contents?: Array<{ parts?: Array<{ text?: string }> }>;
  };
  assert.equal(body.generationConfig?.responseMimeType, "application/json");
  assert.match(body.contents?.[0]?.parts?.[0]?.text ?? "", /en\.wikipedia\.org\/wiki\/Small_business/);
  assert.equal(result.callToAction, draft.callToAction);
  assert.deepEqual(scriptDraftFromModelText(JSON.stringify(result)), result);
});

test("an empty model falls back to gemini-3.5-flash-lite", async () => {
  let requested = "";
  await generateScript({
    topic: draft.topic,
    sources: [source],
    apiKey: "test-key",
    model: "",
    fetchImpl: async (input) => {
      requested = String(input);
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(draft) }] } }],
        }),
        { status: 200 },
      );
    },
  });

  assert.match(requested, /\/models\/gemini-3\.5-flash-lite:generateContent$/);
});

test("GEMINI_MODEL selects the model when the caller does not", async () => {
  const previousModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = "gemini-2.0-flash";
  let requested = "";
  try {
    await generateScript({
      topic: draft.topic,
      sources: [source],
      apiKey: "test-key",
      fetchImpl: async (input) => {
        requested = String(input);
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify(draft) }] } }],
          }),
          { status: 200 },
        );
      },
    });
  } finally {
    restoreEnv("GEMINI_MODEL", previousModel);
  }

  assert.match(requested, /\/models\/gemini-2\.0-flash:generateContent$/);
});

test("a missing Gemini key fails before any request", async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    await assert.rejects(
      () =>
        generateScript({
          topic: draft.topic,
          sources: [source],
          fetchImpl: async () => {
            throw new Error("network should not be called");
          },
        }),
      /GEMINI_API_KEY is missing/,
    );
  } finally {
    restoreEnv("GEMINI_API_KEY", previousKey);
  }
});

test("Gemini error responses stay readable", async () => {
  await assert.rejects(
    () =>
      generateScript({
        topic: draft.topic,
        sources: [source],
        apiKey: "test-key",
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: "API key not valid" } }), {
            status: 400,
          }),
      }),
    /Gemini request failed \(400\): API key not valid/,
  );
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
