import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { loadDotEnv } from "../src/env.js";
import { readSheetConfig } from "../src/sheets.js";

const ENV_KEYS = [
  "GEMINI_API_KEY",
  "GOOGLE_SHEETS_ID",
  "GOOGLE_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_PRIVATE_KEY",
  "GOOGLE_SHEET_TAB",
] as const;

test("loadDotEnv reads a quoted private key and keeps existing variables", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "research-script-agent-"));
  const filePath = path.join(directory, ".env");
  writeFileSync(
    filePath,
    [
      "# comment",
      "GOOGLE_SHEETS_ID=sheet-from-file",
      "GOOGLE_SERVICE_ACCOUNT_EMAIL=bot@example.iam.gserviceaccount.com",
      'GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"',
      "GEMINI_API_KEY=from-file",
      "GOOGLE_SHEET_TAB=Scripts",
      "",
    ].join("\n"),
  );

  const previous = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GEMINI_API_KEY = "already-set";

  try {
    loadDotEnv(filePath);
    assert.equal(process.env.GEMINI_API_KEY, "already-set");
    const config = readSheetConfig();
    assert.equal(config.spreadsheetId, "sheet-from-file");
    assert.equal(config.clientEmail, "bot@example.iam.gserviceaccount.com");
    assert.equal(config.sheetTab, "Scripts");
    assert.equal(
      config.privateKey,
      "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----",
    );
  } finally {
    for (const key of ENV_KEYS) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("loadDotEnv ignores a missing file", () => {
  assert.doesNotThrow(() => loadDotEnv(path.join(tmpdir(), "missing-research-script-agent.env")));
});
