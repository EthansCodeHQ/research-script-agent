import { randomUUID } from "node:crypto";
import { z } from "zod";
import { formatQaNotes, qaStatus, reviewScript } from "./qa.js";

const nonEmpty = z.string({ error: "is required" }).min(1, { error: "is required" });
const httpUrl = z.url({ error: "must be a valid URL" });

export const SearchSourceSchema = z.object({
  title: nonEmpty,
  url: httpUrl,
  snippet: nonEmpty,
});

export type SearchSource = z.infer<typeof SearchSourceSchema>;

export const ScriptDraftSchema = z.object({
  topic: nonEmpty,
  hook: nonEmpty,
  body: nonEmpty,
  callToAction: nonEmpty,
  estimatedSeconds: z
    .number({ error: "is required" })
    .int({ error: "must be a whole number" })
    .positive({ error: "must be greater than 0" }),
  sourceUrls: z
    .array(httpUrl, { error: "is required" })
    .min(1, { error: "needs at least one URL" }),
});

export type ScriptDraft = z.infer<typeof ScriptDraftSchema>;

export const SheetRowSchema = z.object({
  runId: nonEmpty,
  createdAt: z.iso.datetime({ error: "must be an ISO datetime" }),
  topic: nonEmpty,
  hook: nonEmpty,
  body: nonEmpty,
  callToAction: nonEmpty,
  estimatedSeconds: z
    .number({ error: "is required" })
    .int({ error: "must be a whole number" })
    .positive({ error: "must be greater than 0" }),
  sourceUrls: nonEmpty,
  status: z.enum(
    ["PENDING_QA", "QA_FAILED", "PENDING_APPROVAL", "APPROVED", "REJECTED"],
    { error: "must be PENDING_QA, QA_FAILED, PENDING_APPROVAL, APPROVED, or REJECTED" },
  ),
  qaNotes: z.string({ error: "is required" }),
});

export type SheetRow = z.infer<typeof SheetRowSchema>;
export type SheetStatus = SheetRow["status"];

export function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export function toSheetRow(
  draft: ScriptDraft,
  options?: {
    runId?: string;
    createdAt?: string;
    sources?: SearchSource[];
  },
): SheetRow {
  const draftResult = ScriptDraftSchema.safeParse(draft);
  if (!draftResult.success) {
    throw new Error(`Script draft failed validation: ${formatZodError(draftResult.error)}`);
  }

  const validatedDraft = draftResult.data;
  const qa = reviewScript(validatedDraft, options?.sources);
  const rowResult = SheetRowSchema.safeParse({
    runId: options?.runId ?? randomUUID(),
    createdAt: options?.createdAt ?? new Date().toISOString(),
    topic: validatedDraft.topic,
    hook: validatedDraft.hook,
    body: validatedDraft.body,
    callToAction: validatedDraft.callToAction,
    estimatedSeconds: validatedDraft.estimatedSeconds,
    sourceUrls: validatedDraft.sourceUrls.join("\n"),
    status: qaStatus(qa),
    qaNotes: formatQaNotes(qa),
  });
  if (!rowResult.success) {
    throw new Error(`Sheet row failed validation: ${formatZodError(rowResult.error)}`);
  }

  const row = rowResult.data;
  return {
    runId: row.runId,
    createdAt: row.createdAt,
    topic: row.topic,
    hook: row.hook,
    body: row.body,
    callToAction: row.callToAction,
    estimatedSeconds: row.estimatedSeconds,
    sourceUrls: row.sourceUrls,
    status: row.status,
    qaNotes: row.qaNotes,
  };
}
