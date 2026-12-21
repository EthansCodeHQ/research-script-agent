import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDotEnv } from "./env.js";
import { FIXTURE_CREATED_AT, FIXTURE_RUN_ID, createDryRunFetch } from "./fixtures.js";
import { generateScript } from "./llm.js";
import { reviewScript, type QaResult } from "./qa.js";
import { toSheetRow, type SheetRow } from "./schema.js";
import { searchTopic, type FetchLike } from "./search.js";
import { appendSheetRow } from "./sheets.js";

export type CliResult = SheetRow & {
  elapsedMs: number;
  qa: QaResult;
};

export const MAX_TOPIC_LENGTH = 120;

export function usage(): string {
  return 'Usage: npm run run -- --topic "AI automation for small businesses" [--dry-run] [--skip-sheets]';
}

export function normalizeTopic(raw: string): string {
  const topic = raw.trim();
  if (!topic) {
    throw new Error("Topic is empty.");
  }
  if (topic.length > MAX_TOPIC_LENGTH) {
    throw new Error(`Topic is longer than ${MAX_TOPIC_LENGTH} characters.`);
  }
  if (/[\u0000-\u001F\u007F]/.test(topic)) {
    throw new Error("Topic contains a control character.");
  }
  return topic;
}

export function parseArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): { topic: string; dryRun: boolean; skipSheets: boolean } {
  let topic: string | undefined;
  let dryRun = false;
  let skipSheets = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (arg === "--skip-sheets") {
      skipSheets = true;
      continue;
    }

    if (arg === "--topic") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for --topic.\n${usage()}`);
      }
      topic = value;
      index += 1;
      continue;
    }

    if (arg.startsWith("--topic=")) {
      topic = arg.slice("--topic=".length);
      continue;
    }

    throw new Error(`Unknown argument: ${arg}\n${usage()}`);
  }

  const chosen = topic ?? env.TOPIC;
  if (chosen === undefined) {
    throw new Error(`Missing --topic.\n${usage()}`);
  }

  return { topic: normalizeTopic(chosen), dryRun, skipSheets };
}

export async function execute(options: {
  topic: string;
  dryRun: boolean;
  skipSheets?: boolean;
}): Promise<CliResult> {
  const topic = normalizeTopic(options.topic);
  const started = performance.now();
  const produced = options.dryRun
    ? await produce(topic, createDryRunFetch(topic), {
        runId: FIXTURE_RUN_ID,
        createdAt: FIXTURE_CREATED_AT,
        apiKey: "dry-run",
        model: "gemini-3.5-flash-lite",
      })
    : await produceLive(topic, options.skipSheets === true);
  return {
    ...produced.row,
    qa: produced.qa,
    elapsedMs: Math.max(0, Math.round(performance.now() - started)),
  };
}

async function produceLive(
  topic: string,
  skipSheets: boolean,
): Promise<{ row: SheetRow; qa: QaResult }> {
  loadDotEnv();
  const produced = await produce(topic, fetch);
  if (!skipSheets) await appendSheetRow(produced.row);
  return produced;
}

async function produce(
  topic: string,
  fetchImpl: FetchLike,
  options?: {
    runId?: string;
    createdAt?: string;
    apiKey?: string;
    model?: string;
  },
): Promise<{ row: SheetRow; qa: QaResult }> {
  const sources = await searchTopic(topic, { fetchImpl });
  const draft = await generateScript({
    topic,
    sources,
    fetchImpl,
    apiKey: options?.apiKey,
    model: options?.model,
  });
  const qa = reviewScript(draft, sources);
  const row = toSheetRow(draft, {
    runId: options?.runId,
    createdAt: options?.createdAt,
    sources,
  });
  return { row, qa };
}

async function main(): Promise<void> {
  try {
    const row = await execute(parseArgs(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(row, null, 2)}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  void main();
}
