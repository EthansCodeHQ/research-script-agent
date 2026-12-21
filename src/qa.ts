import { z } from "zod";
import type { ScriptDraft, SearchSource } from "./schema.js";

export const QA_RULES = {
  hookWords: { min: 5, max: 25 },
  bodyWords: { min: 35, max: 180 },
  callToActionWords: { min: 4, max: 25 },
  seconds: { min: 15, max: 90 },
  wordsPerSecond: { min: 2, max: 3.5 },
  targetWordsPerSecond: 2.5,
} as const;

export const QaCheckSchema = z.object({
  name: z.string().min(1),
  passed: z.boolean(),
  detail: z.string().min(1),
});

export const QaResultSchema = z.object({
  passed: z.boolean(),
  score: z.number().int().min(0).max(100),
  checks: z.array(QaCheckSchema).min(1),
  summary: z.string().min(1),
});

export type QaCheck = z.infer<typeof QaCheckSchema>;
export type QaResult = z.infer<typeof QaResultSchema>;

export function countWords(value: string): number {
  const matches = value.match(/[A-Za-z0-9]+(?:['\u2019-]?[A-Za-z0-9]+)*/g);
  return matches?.length ?? 0;
}

export function reviewScript(draft: ScriptDraft, sources?: SearchSource[]): QaResult {
  const checks = [
    checkLength("hook", draft.hook, QA_RULES.hookWords.min, QA_RULES.hookWords.max),
    checkLength("body", draft.body, QA_RULES.bodyWords.min, QA_RULES.bodyWords.max),
    checkLength(
      "callToAction",
      draft.callToAction,
      QA_RULES.callToActionWords.min,
      QA_RULES.callToActionWords.max,
    ),
    checkDuration(draft),
    checkSourceUrls(draft.sourceUrls, sources),
  ];
  const passedCount = checks.filter((check) => check.passed).length;
  const failedCount = checks.length - passedCount;
  const result = {
    passed: failedCount === 0,
    score: Math.round((passedCount / checks.length) * 100),
    checks,
    summary:
      failedCount === 0
        ? `${checks.length} checks passed.`
        : `${failedCount} of ${checks.length} checks failed.`,
  };
  return QaResultSchema.parse(result);
}

export function formatQaNotes(result: QaResult): string {
  if (result.passed) {
    return `PASS (${result.score}/100): ${result.summary}`;
  }
  const failed = result.checks
    .filter((check) => !check.passed)
    .map((check) => `${check.name}: ${check.detail}`)
    .join("; ");
  return `FAIL (${result.score}/100): ${failed}`;
}

export function qaStatus(result: QaResult): "PENDING_APPROVAL" | "QA_FAILED" {
  return result.passed ? "PENDING_APPROVAL" : "QA_FAILED";
}

export function secondsForSpokenWords(spokenWords: number): number {
  const raw = Math.round(spokenWords / QA_RULES.targetWordsPerSecond);
  return Math.min(QA_RULES.seconds.max, Math.max(QA_RULES.seconds.min, raw));
}

function checkLength(name: string, text: string, min: number, max: number): QaCheck {
  const count = countWords(text);
  const problems: string[] = [];
  if (count < min || count > max) {
    problems.push(`${count} words, expected ${min}-${max}`);
  }
  const placeholder = findPlaceholder(text);
  if (placeholder) {
    problems.push(`contains placeholder text "${placeholder}"`);
  }
  return {
    name,
    passed: problems.length === 0,
    detail: problems.length === 0 ? `${count} words` : problems.join("; "),
  };
}

function checkDuration(draft: ScriptDraft): QaCheck {
  const spokenWords =
    countWords(draft.hook) + countWords(draft.body) + countWords(draft.callToAction);
  const seconds = draft.estimatedSeconds;
  const rate = seconds > 0 ? spokenWords / seconds : Number.POSITIVE_INFINITY;
  const secondsOk = seconds >= QA_RULES.seconds.min && seconds <= QA_RULES.seconds.max;
  const rateOk = rate >= QA_RULES.wordsPerSecond.min && rate <= QA_RULES.wordsPerSecond.max;
  const detail =
    `${seconds} seconds for ${spokenWords} spoken words ` +
    `(${formatRate(rate)} words/sec); expected ${QA_RULES.seconds.min}-${QA_RULES.seconds.max} seconds ` +
    `and ${QA_RULES.wordsPerSecond.min}-${QA_RULES.wordsPerSecond.max} words/sec`;
  return {
    name: "estimatedSeconds",
    passed: secondsOk && rateOk,
    detail,
  };
}

function checkSourceUrls(urls: string[], sources?: SearchSource[]): QaCheck {
  const problems: string[] = [];
  const httpsUrls: string[] = [];
  for (const url of urls) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(url);
    } catch {
      problems.push(`${url} is not a valid URL`);
      continue;
    }
    if (parsed.protocol === "https:") httpsUrls.push(url);
    else problems.push(`${url} must use https`);
  }
  if (httpsUrls.length === 0) {
    problems.push("at least one https URL is required");
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const url of urls) {
    if (seen.has(url)) duplicates.add(url);
    seen.add(url);
  }
  if (duplicates.size > 0) {
    problems.push(`duplicate URL ${[...duplicates].join(", ")}`);
  }

  if (sources) {
    const allowed = new Set(sources.map((source) => source.url));
    const missing = urls.filter((url) => !allowed.has(url));
    if (missing.length > 0) {
      problems.push(`not in the research sources: ${missing.join(", ")}`);
    }
  }

  return {
    name: "sourceUrls",
    passed: problems.length === 0,
    detail:
      problems.length === 0
        ? `${httpsUrls.length} unique https ${httpsUrls.length === 1 ? "URL" : "URLs"}`
        : problems.join("; "),
  };
}

function findPlaceholder(text: string): string | undefined {
  if (/\btodo\b/i.test(text)) return "TODO";
  if (/lorem ipsum/i.test(text)) return "Lorem ipsum";
  return undefined;
}

function formatRate(rate: number): string {
  if (!Number.isFinite(rate)) return "unavailable";
  return rate.toFixed(2);
}
