import assert from "node:assert/strict";
import test from "node:test";
import { fixtureDraft } from "../src/fixtures.js";
import { countWords, formatQaNotes, reviewScript } from "../src/qa.js";
import { toSheetRow, type ScriptDraft, type SearchSource } from "../src/schema.js";

const createdAt = "2026-01-01T00:00:00.000Z";

test("a typographic apostrophe stays inside one word", () => {
  assert.equal(countWords("don\u2019t stop"), 2);
});

test("a valid draft passes QA and maps to PENDING_APPROVAL", () => {
  const draft = fixtureDraft("AI automation for small businesses");
  const sources = sourcesFor(draft);
  const qa = reviewScript(draft, sources);
  const row = toSheetRow(draft, { runId: "qa-pass", createdAt, sources });

  assert.equal(qa.passed, true);
  assert.equal(qa.score, 100);
  assert.equal(qa.checks.length, 5);
  assert.equal(row.status, "PENDING_APPROVAL");
  assert.equal(row.qaNotes, `PASS (100/100): ${qa.summary}`);
  assert.equal(row.qaNotes, formatQaNotes(qa));
});

test("QA fails closed for bad URLs, duplicates, length, and placeholder text", () => {
  const cases: Array<{ name: string; draft: ScriptDraft; note: RegExp }> = [
    {
      name: "missing https URL",
      draft: {
        ...fixtureDraft("budget laptops"),
        sourceUrls: ["http://example.com/laptops"],
      },
      note: /sourceUrls: .*must use https/,
    },
    {
      name: "duplicate URLs",
      draft: {
        ...fixtureDraft("budget laptops"),
        sourceUrls: [
          "https://en.wikipedia.org/wiki/Laptop",
          "https://en.wikipedia.org/wiki/Laptop",
        ],
      },
      note: /sourceUrls: .*duplicate URL https:\/\/en\.wikipedia\.org\/wiki\/Laptop/,
    },
    {
      name: "body too short",
      draft: { ...fixtureDraft("budget laptops"), body: "Too short to read aloud." },
      note: /body: \d+ words, expected 35-180/,
    },
    {
      name: "body too long",
      draft: { ...fixtureDraft("budget laptops"), body: Array.from({ length: 181 }, () => "word").join(" ") },
      note: /body: 181 words, expected 35-180/,
    },
    {
      name: "placeholder text",
      draft: { ...fixtureDraft("budget laptops"), hook: "TODO: write a real hook for this topic." },
      note: /hook: .*placeholder text "TODO"/,
    },
    {
      name: "lorem ipsum",
      draft: {
        ...fixtureDraft("budget laptops"),
        body: `${fixtureDraft("budget laptops").body} Lorem ipsum dolor sit amet.`,
      },
      note: /body: .*placeholder text "Lorem ipsum"/,
    },
  ];

  for (const item of cases) {
    const qa = reviewScript(item.draft);
    const row = toSheetRow(item.draft, { runId: "qa-fail", createdAt });
    assert.equal(qa.passed, false, item.name);
    assert.ok(qa.score < 100, item.name);
    assert.equal(row.status, "QA_FAILED", item.name);
    assert.match(row.qaNotes, /^FAIL \(\d+\/100\): /, item.name);
    assert.match(row.qaNotes, item.note, `${item.name}: ${row.qaNotes}`);
  }
});

test("source URLs must belong to the research that was passed in", () => {
  const draft = fixtureDraft("graphics cards");
  const unrelated: SearchSource[] = [
    {
      title: "Other page",
      url: "https://en.wikipedia.org/wiki/Unrelated",
      snippet: "This page was not cited by the draft.",
    },
  ];
  const qa = reviewScript(draft, unrelated);
  const row = toSheetRow(draft, { runId: "qa-sources", createdAt, sources: unrelated });
  assert.equal(qa.passed, false);
  assert.match(qa.checks.find((check) => check.name === "sourceUrls")?.detail ?? "", /not in the research sources/);
  assert.equal(row.status, "QA_FAILED");
  assert.match(row.qaNotes, /sourceUrls:/);
});

function sourcesFor(draft: ScriptDraft): SearchSource[] {
  return draft.sourceUrls.map((url) => ({
    title: "Source",
    url,
    snippet: "A fixture page used to check the source list.",
  }));
}
