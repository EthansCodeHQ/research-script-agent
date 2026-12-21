import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { FIXTURE_CREATED_AT, FIXTURE_RUN_ID, FIXTURE_SOURCE_URLS } from "../src/fixtures.js";
import { parseArgs } from "../src/cli.js";
import { formatQaNotes } from "../src/qa.js";
import { SheetRowSchema } from "../src/schema.js";

const root = repoRoot();
const cliPath = path.join(root, "dist", "src", "cli.js");

test("dry-run CLI prints a QA-passing row without API keys", () => {
  assert.equal(existsSync(cliPath), true, `missing compiled CLI at ${cliPath}`);
  const result = spawnSync(
    process.execPath,
    ["--enable-source-maps", cliPath, "--topic", "AI automation for small businesses", "--dry-run"],
    {
      cwd: root,
      encoding: "utf8",
      env: cleanEnv(),
      timeout: 15_000,
    },
  );

  assert.equal(
    result.status,
    0,
    `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.equal(result.stderr, "");

  const output = JSON.parse(result.stdout) as {
    status?: string;
    qaNotes?: string;
    elapsedMs?: number;
    qa?: { passed?: boolean; score?: number; checks?: unknown[] };
  };
  const row = SheetRowSchema.parse(output);
  assert.equal(row.status, "PENDING_APPROVAL");
  assert.equal(row.runId, FIXTURE_RUN_ID);
  assert.equal(row.createdAt, FIXTURE_CREATED_AT);
  assert.equal(row.topic, "AI automation for small businesses");
  assert.match(row.qaNotes, /^PASS \(100\/100\):/);
  assert.equal(row.qaNotes, formatQaNotes(output.qa as Parameters<typeof formatQaNotes>[0]));
  assert.equal(row.sourceUrls, FIXTURE_SOURCE_URLS.join("\n"));
  assert.match(row.hook, /AI automation for small businesses/);
  assert.match(row.callToAction, /automate its first step today/);
  assert.equal(output.qa?.passed, true);
  assert.equal(output.qa?.score, 100);
  assert.equal(output.qa?.checks?.length, 5);
  assert.equal(Number.isInteger(output.elapsedMs), true);
  assert.ok((output.elapsedMs ?? -1) >= 0);
});

test("parseArgs accepts --skip-sheets", () => {
  assert.deepEqual(parseArgs(["--topic", "graphics cards", "--skip-sheets"]), {
    topic: "graphics cards",
    dryRun: false,
    skipSheets: true,
  });
  assert.equal(parseArgs(["--topic", "graphics cards"]).skipSheets, false);
});

test("parseArgs validates the topic and accepts TOPIC from the environment", () => {
  assert.equal(parseArgs(["--topic", "  graphics cards  "]).topic, "graphics cards");
  assert.equal(parseArgs([], { TOPIC: "graphics cards" }).topic, "graphics cards");
  assert.equal(parseArgs(["--topic", "graphics cards"], { TOPIC: "ignored" }).topic, "graphics cards");
  assert.throws(() => parseArgs(["--topic", "   "]), /Topic is empty/);
  assert.throws(() => parseArgs(["--topic", "a".repeat(121)]), /longer than 120/);
  assert.throws(() => parseArgs(["--topic", "graphics\ncards"]), /control character/);
  assert.throws(() => parseArgs([], {}), /Missing --topic/);
});

test("dry-run CLI reads TOPIC when --topic is omitted", () => {
  const result = spawnSync(process.execPath, ["--enable-source-maps", cliPath, "--dry-run"], {
    cwd: root,
    encoding: "utf8",
    env: { ...cleanEnv(), TOPIC: "graphics cards" },
    timeout: 15_000,
  });

  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  const row = SheetRowSchema.parse(JSON.parse(result.stdout));
  assert.equal(row.topic, "graphics cards");
  assert.equal(row.status, "PENDING_APPROVAL");
});

test("the CLI rejects a missing topic", () => {
  const result = spawnSync(process.execPath, [cliPath], {
    cwd: root,
    encoding: "utf8",
    env: cleanEnv(),
    timeout: 15_000,
  });

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Missing --topic/);
  assert.match(result.stderr, /npm run run -- --topic/);
});

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of [
    "GEMINI_API_KEY",
    "GEMINI_MODEL",
    "GOOGLE_SHEETS_ID",
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "GOOGLE_PRIVATE_KEY",
    "GOOGLE_SHEET_TAB",
    "TOPIC",
  ]) {
    delete env[key];
  }
  return env;
}

function repoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const parent = path.basename(path.dirname(here));
  return parent === "dist" ? path.resolve(here, "..", "..") : path.resolve(here, "..");
}
