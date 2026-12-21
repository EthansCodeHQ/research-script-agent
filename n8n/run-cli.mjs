import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const topic = readTopic(".n8n-topic");
const result = spawnSync("npm run run", {
  shell: true,
  encoding: "utf8",
  env: { ...process.env, TOPIC: topic },
});

process.stdout.write(result.stdout ?? "");
process.stderr.write(result.stderr ?? "");
process.exit(result.status ?? 1);

function readTopic(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    process.stderr.write("Topic file .n8n-topic is missing. Start n8n from the repo root.\n");
    process.exit(1);
  }

  const topic = raw.trim();
  if (!topic || topic.length > 120 || /[\u0000-\u001F\u007F`$;&|><\\"'\n\r]/.test(topic)) {
    process.stderr.write("Topic file .n8n-topic is empty or contains a character that is not allowed.\n");
    process.exit(1);
  }
  return topic;
}
