import { createSign } from "node:crypto";
import { SheetRowSchema, formatZodError, type SheetRow } from "./schema.js";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
// This token can write spreadsheets shared with the service account.
// Share only the target sheet with that account.
const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export const SHEET_COLUMNS = [
  "runId",
  "createdAt",
  "topic",
  "hook",
  "body",
  "callToAction",
  "estimatedSeconds",
  "sourceUrls",
  "status",
  "qaNotes",
] as const;

export type SheetConfig = {
  spreadsheetId: string;
  clientEmail: string;
  privateKey: string;
  sheetTab: string;
};

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export function readSheetConfig(env: NodeJS.ProcessEnv = process.env): SheetConfig {
  return {
    spreadsheetId: spreadsheetId(required(env, "GOOGLE_SHEETS_ID")),
    clientEmail: required(env, "GOOGLE_SERVICE_ACCOUNT_EMAIL"),
    privateKey: normalizePrivateKey(required(env, "GOOGLE_PRIVATE_KEY")),
    sheetTab: env.GOOGLE_SHEET_TAB?.trim() || "Sheet1",
  };
}

export function sheetRowValues(row: SheetRow): Array<string | number> {
  return SHEET_COLUMNS.map((column) => row[column]);
}

export async function appendSheetRow(
  row: SheetRow,
  options?: {
    config?: SheetConfig;
    fetchImpl?: FetchLike;
  },
): Promise<void> {
  const result = SheetRowSchema.safeParse(row);
  if (!result.success) {
    throw new Error(`Sheet row failed validation: ${formatZodError(result.error)}`);
  }

  const config = options?.config ?? readSheetConfig();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const accessToken = await fetchAccessToken(config, fetchImpl);
  const range = `${quoteTab(config.sheetTab)}!A:J`;
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}` +
    `/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const response = await request(
    fetchImpl,
    url,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        range,
        majorDimension: "ROWS",
        values: [sheetRowValues(result.data)],
      }),
      signal: AbortSignal.timeout(30_000),
    },
    "Google Sheets append",
  );
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Google Sheets append failed (${response.status}): ${summarize(raw)}`);
  }
}

export function normalizePrivateKey(key: string): string {
  let value = key.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }
  return value.replace(/\\n/g, "\n");
}

function spreadsheetId(value: string): string {
  const match = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match?.[1] ?? value;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is missing. Add it to .env (see .env.example).`);
  }
  return value;
}

async function fetchAccessToken(config: SheetConfig, fetchImpl: FetchLike): Promise<string> {
  const assertion = signServiceAccountJwt(config.clientEmail, config.privateKey);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });
  const response = await request(
    fetchImpl,
    TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(30_000),
    },
    "Google auth",
  );
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Google auth failed (${response.status}): ${summarize(raw)}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("Google auth returned invalid JSON.");
  }
  const token = (payload as { access_token?: unknown }).access_token;
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("Google auth response did not include an access token.");
  }
  return token;
}

function signServiceAccountJwt(clientEmail: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iss: clientEmail,
      scope: SHEETS_SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const key = normalizePrivateKey(privateKey);
  let signature: Buffer;
  try {
    const signer = createSign("RSA-SHA256");
    signer.update(unsigned);
    signer.end();
    signature = signer.sign(key);
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0]?.slice(0, 180) : "unknown error";
    throw new Error(
      `GOOGLE_PRIVATE_KEY could not be used to sign the request (${reason}). Wrap the .env value in double quotes and keep \\n between the PEM lines.`,
    );
  }
  return `${unsigned}.${base64url(signature)}`;
}

function base64url(value: string | Buffer): string {
  const buffer = typeof value === "string" ? Buffer.from(value) : value;
  return buffer.toString("base64url");
}

function quoteTab(tab: string): string {
  if (/^[A-Za-z0-9_]+$/.test(tab)) return tab;
  return `'${tab.replace(/'/g, "''")}'`;
}

function summarize(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string };
      error_description?: string;
    };
    const message = parsed.error?.message ?? parsed.error_description;
    if (message) return message.slice(0, 400);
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
