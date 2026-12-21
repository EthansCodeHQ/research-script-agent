import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

type WorkflowNode = {
  name?: unknown;
  type?: unknown;
  parameters?: Record<string, unknown>;
  credentials?: Record<string, { name?: unknown; id?: unknown; value?: unknown }>;
};

type WorkflowLink = {
  node?: unknown;
  type?: unknown;
  index?: unknown;
};

type Workflow = {
  name?: unknown;
  nodes?: WorkflowNode[];
  connections?: Record<string, { main?: unknown }>;
};

test("n8n workflow JSON connects QA failure away from human approval", () => {
  const workflow = JSON.parse(readFileSync(workflowPath(), "utf8")) as Workflow;
  assert.equal(typeof workflow.name, "string");
  assert.ok(Array.isArray(workflow.nodes));
  assert.ok((workflow.nodes?.length ?? 0) >= 8);

  const names = new Set<string>();
  for (const node of workflow.nodes ?? []) {
    assert.equal(typeof node.name, "string");
    assert.equal(typeof node.type, "string");
    const name = node.name as string;
    assert.equal(names.has(name), false, `duplicate node ${name}`);
    names.add(name);
  }

  const connections = workflow.connections ?? {};
  for (const [source, outputs] of Object.entries(connections)) {
    assert.equal(names.has(source), true, `connection source ${source}`);
    assert.ok(Array.isArray(outputs.main), `${source} is missing main outputs`);
    for (const branch of outputs.main as unknown[]) {
      assert.ok(Array.isArray(branch), `${source} has a branch that is not a list`);
      for (const link of branch as WorkflowLink[]) {
        assert.equal(typeof link.node, "string");
        assert.equal(names.has(link.node as string), true, `missing node ${String(link.node)}`);
        assert.equal(link.type, "main");
        assert.equal(typeof link.index, "number");
      }
    }
  }

  const byName = new Map((workflow.nodes ?? []).map((node) => [node.name as string, node]));
  assert.equal(byName.get("Human Approval")?.type, "n8n-nodes-base.wait");
  assert.equal(byName.get("Human Approval")?.parameters?.resume, "form");
  assert.equal(byName.get("Run Research Script")?.type, "n8n-nodes-base.executeCommand");
  assert.equal(firstTarget("Manual Trigger", connections), "Resolve Topic");
  assert.equal(firstTarget("Webhook", connections), "Resolve Topic");
  assert.equal(firstTarget("Resolve Topic", connections), "Topic to File");
  assert.equal(firstTarget("Topic to File", connections), "Write Topic File");
  assert.equal(firstTarget("Write Topic File", connections), "Run Research Script");

  const webhook = byName.get("Webhook");
  assert.equal(webhook?.parameters?.authentication, "headerAuth");
  assert.equal(webhook?.credentials?.httpHeaderAuth?.name, "Research script webhook");
  assert.equal(webhook?.credentials?.httpHeaderAuth?.id, undefined);
  assert.equal(webhook?.credentials?.httpHeaderAuth?.value, undefined);

  const command = byName.get("Run Research Script")?.parameters?.command;
  assert.equal(command, "node n8n/run-cli.mjs");
  assert.equal(String(command).includes("$json.topic"), false);
  assert.equal(String(command).includes("{{"), false);

  const resolveCode = String(byName.get("Resolve Topic")?.parameters?.jsCode ?? "");
  assert.match(resolveCode, /120/);
  assert.match(resolveCode, /character that is not allowed/);
  assert.equal(resolveCode.includes("npm run run"), false);
  assert.equal(resolveCode.includes("$json.topic"), false);
  assert.equal(branchTarget("Pending Approval?", 0, connections), "Human Approval");
  assert.equal(branchTarget("Pending Approval?", 1, connections), "QA Failed?");
  assert.equal(branchTarget("QA Failed?", 0, connections), "QA Failed");
  assert.equal(branchTarget("Approved?", 0, connections), "Mark Approved");
  assert.equal(branchTarget("Approved?", 1, connections), "Mark Rejected");

  assert.equal(reachable("QA Failed", "Mark Approved", connections), false);
  assert.equal(reachable("QA Failed", "Mark Rejected", connections), false);
  assert.equal(reachable("QA Failed", "Human Approval", connections), false);
  assert.equal(reachable("Human Approval", "Mark Approved", connections), true);
  assert.equal(reachable("Human Approval", "Mark Rejected", connections), true);

  const serialized = JSON.stringify(workflow);
  for (const token of ["PENDING_APPROVAL", "QA_FAILED", "APPROVED", "REJECTED", "node n8n/run-cli.mjs"]) {
    assert.match(serialized, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.equal(serialized.includes("$json.topic"), false);
  assert.equal(serialized.includes("$json.command"), false);
});

function workflowPath(): string {
  return path.join(repoRoot(), "n8n", "workflow.json");
}

function firstTarget(source: string, connections: Workflow["connections"]): string | undefined {
  return branchTarget(source, 0, connections);
}

function branchTarget(
  source: string,
  branchIndex: number,
  connections: Workflow["connections"],
): string | undefined {
  const branch = (connections?.[source]?.main as unknown[][] | undefined)?.[branchIndex];
  const link = branch?.[0] as WorkflowLink | undefined;
  return typeof link?.node === "string" ? link.node : undefined;
}

function reachable(start: string, goal: string, connections: Workflow["connections"]): boolean {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    const branches = (connections?.[current]?.main as unknown[][] | undefined) ?? [];
    for (const branch of branches) {
      for (const link of branch as WorkflowLink[]) {
        if (typeof link.node !== "string") continue;
        if (link.node === goal) return true;
        queue.push(link.node);
      }
    }
  }
  return false;
}

function repoRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const parent = path.basename(path.dirname(here));
  return parent === "dist" ? path.resolve(here, "..", "..") : path.resolve(here, "..");
}
