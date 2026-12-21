import assert from "node:assert/strict";
import test from "node:test";
import { scriptDraftFromModelText } from "../src/llm.js";
import { SheetRowSchema, toSheetRow } from "../src/schema.js";

const validDraft = {
  topic: "AI automation for small businesses",
  hook: "Your next hire might be a checklist.",
  body: "Most small teams lose hours to copy-paste work between the same five tools.",
  callToAction: "Write down one weekly task to automate.",
  estimatedSeconds: 40,
  sourceUrls: ["https://en.wikipedia.org/wiki/Small_business"],
};

test("valid model JSON is QA-checked before it becomes a sheet row", () => {
  const draft = scriptDraftFromModelText(JSON.stringify(validDraft));
  const row = toSheetRow(draft, {
    runId: "test-run",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  assert.equal(row.status, "QA_FAILED");
  assert.match(row.qaNotes, /^FAIL \(\d+\/100\):/);
  assert.match(row.qaNotes, /body/);
  assert.equal(row.runId, "test-run");
  assert.equal(row.createdAt, "2026-01-01T00:00:00.000Z");
  assert.equal(row.topic, validDraft.topic);
  assert.equal(row.hook, validDraft.hook);
  assert.equal(row.body, validDraft.body);
  assert.equal(row.callToAction, validDraft.callToAction);
  assert.equal(row.estimatedSeconds, 40);
  assert.equal(row.sourceUrls, "https://en.wikipedia.org/wiki/Small_business");
  assert.deepEqual(SheetRowSchema.parse(row), row);
});

test("fenced model JSON still passes validation", () => {
  const draft = scriptDraftFromModelText(`\`\`\`json\n${JSON.stringify(validDraft)}\n\`\`\``);
  assert.equal(draft.hook, validDraft.hook);
  assert.equal(draft.sourceUrls.length, 1);
});

test("malformed model JSON is rejected", () => {
  assert.throws(
    () => scriptDraftFromModelText("{"),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Model response was not valid JSON/);
      return true;
    },
  );
});

test("missing fields are rejected with a readable error", () => {
  assert.throws(
    () => scriptDraftFromModelText(JSON.stringify({ topic: "Only a topic" })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Script draft failed validation/);
      for (const field of ["hook", "body", "callToAction", "estimatedSeconds", "sourceUrls"]) {
        assert.match(error.message, new RegExp(`\\b${field}\\b`));
      }
      return true;
    },
  );
});

test("a source value that is not a URL is rejected", () => {
  assert.throws(
    () => scriptDraftFromModelText(JSON.stringify({ ...validDraft, sourceUrls: ["not-a-url"] })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /Script draft failed validation/);
      assert.match(error.message, /sourceUrls\.0/);
      return true;
    },
  );
});

test("an empty source list is rejected", () => {
  assert.throws(
    () => scriptDraftFromModelText(JSON.stringify({ ...validDraft, sourceUrls: [] })),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /sourceUrls/);
      return true;
    },
  );
});
