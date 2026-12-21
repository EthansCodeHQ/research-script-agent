import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { fixtureDraft } from "../src/fixtures.js";
import { toSheetRow, type SheetRow } from "../src/schema.js";
import { appendSheetRow, readSheetConfig, type FetchLike } from "../src/sheets.js";

test("sheet config reads the spreadsheet id and unescapes the private key", () => {
  const config = readSheetConfig({
    GOOGLE_SHEETS_ID: "https://docs.google.com/spreadsheets/d/abc123-_XYZ/edit#gid=0",
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@example.iam.gserviceaccount.com",
    GOOGLE_PRIVATE_KEY: '"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"',
    GOOGLE_SHEET_TAB: "  ",
  });

  assert.equal(config.spreadsheetId, "abc123-_XYZ");
  assert.equal(config.clientEmail, "bot@example.iam.gserviceaccount.com");
  assert.equal(config.sheetTab, "Sheet1");
  assert.equal(config.privateKey, "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n");
});

test("missing sheet settings name the variable to add", () => {
  assert.throws(() => readSheetConfig({}), /GOOGLE_SHEETS_ID is missing/);
  assert.throws(
    () => readSheetConfig({ GOOGLE_SHEETS_ID: "abc" }),
    /GOOGLE_SERVICE_ACCOUNT_EMAIL is missing/,
  );
  assert.throws(
    () =>
      readSheetConfig({
        GOOGLE_SHEETS_ID: "abc",
        GOOGLE_SERVICE_ACCOUNT_EMAIL: "bot@example.iam.gserviceaccount.com",
      }),
    /GOOGLE_PRIVATE_KEY is missing/,
  );
});

test("an invalid sheet row is rejected before any network call", async () => {
  const row = { ...sampleRow(), status: "DONE" } as unknown as SheetRow;
  await assert.rejects(
    () =>
      appendSheetRow(row, {
        config: {
          spreadsheetId: "sheet-id",
          clientEmail: "bot@example.iam.gserviceaccount.com",
          privateKey: "not-used",
          sheetTab: "Sheet1",
        },
        fetchImpl: async () => {
          throw new Error("network should not be called");
        },
      }),
    /Sheet row failed validation: status:/,
  );
});

test("append sends one validated row with a spreadsheets-scoped token", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const exported = privateKey.export({ type: "pkcs8", format: "pem" });
  const pem = typeof exported === "string" ? exported : Buffer.from(exported).toString("utf8");
  const escapedKey = `"${pem.trim().replace(/\n/g, "\\n")}"`;

  const calls: Array<{ url: string; body: string; authorization: string }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = String(input);
    const body = bodyText(init?.body);
    const authorization = new Headers(init?.headers).get("authorization") ?? "";
    calls.push({ url, body, authorization });
    if (url.includes("oauth2.googleapis.com")) {
      return new Response(JSON.stringify({ access_token: "test-token", token_type: "Bearer" }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
  };

  const row = sampleRow();
  await appendSheetRow(row, {
    config: {
      spreadsheetId: "sheet-id",
      clientEmail: "bot@example.iam.gserviceaccount.com",
      privateKey: escapedKey,
      sheetTab: "Scripts",
    },
    fetchImpl,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, "https://oauth2.googleapis.com/token");
  const tokenBody = new URLSearchParams(calls[0]?.body ?? "");
  assert.equal(tokenBody.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const jwt = tokenBody.get("assertion");
  assert.ok(jwt);
  const [header, payload, signature] = jwt.split(".");
  assert.ok(header && payload && signature);
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
    iss: string;
    scope: string;
    aud: string;
  };
  assert.equal(claims.iss, "bot@example.iam.gserviceaccount.com");
  assert.equal(claims.scope, "https://www.googleapis.com/auth/spreadsheets");
  assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${header}.${payload}`);
  verifier.end();
  assert.equal(verifier.verify(publicKey, Buffer.from(signature, "base64url")), true);

  const sheetsCall = calls[1];
  assert.ok(sheetsCall);
  assert.match(sheetsCall.url, /\/spreadsheets\/sheet-id\/values\/Scripts!A%3AJ:append/);
  assert.match(sheetsCall.url, /valueInputOption=USER_ENTERED/);
  assert.equal(sheetsCall.authorization, "Bearer test-token");
  assert.equal(sheetsCall.body.includes("PRIVATE KEY"), false);
  const sent = JSON.parse(sheetsCall.body) as { values: Array<Array<string | number>> };
  assert.deepEqual(sent.values, [
    [
      row.runId,
      row.createdAt,
      row.topic,
      row.hook,
      row.body,
      row.callToAction,
      row.estimatedSeconds,
      row.sourceUrls,
      row.status,
      row.qaNotes,
    ],
  ]);
  assert.equal(row.status, "PENDING_APPROVAL");
  assert.match(row.qaNotes, /^PASS \(100\/100\):/);
});

function sampleRow(): SheetRow {
  return toSheetRow(fixtureDraft("AI automation for small businesses"), {
    runId: "row-1",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
}

function bodyText(body: RequestInit["body"]): string {
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  return "";
}
