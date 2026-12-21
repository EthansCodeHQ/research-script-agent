# Human approval in n8n

This workflow runs the research-script CLI, and it stops for a person before a passing draft is marked approved. It is meant to run with `npx n8n` on the same computer as the repo. Docker is not required.

```mermaid
flowchart TD
  Trigger[Manual trigger or webhook] --> Resolve[Resolve topic]
  Resolve --> CLI[Fixed CLI command]
  CLI --> Parse[Parse JSON]
  Parse --> Gate{status is PENDING_APPROVAL?}
  Gate -->|yes| Wait[Wait form: Approve or Reject]
  Gate -->|no| Qa{status is QA_FAILED?}
  Wait -->|Approve| Approved[Sheet status APPROVED]
  Wait -->|Reject| Rejected[Sheet status REJECTED]
  Qa -->|yes| Stop[Stop. Row stays QA_FAILED]
  Qa -->|no| Other[Stop. Unexpected status]
```

## Start n8n on localhost

From the repo root:

```bash
npx n8n
```

On Windows PowerShell, use the same command. The first launch asks you to create a local owner account. Open the UI at `http://localhost:5678`.

Keep n8n on localhost. Do not bind it to a public address, and do not forward port 5678. The webhook can start a local command, so it should stay on your machine.

Start n8n from the repo root. The Execute Command node runs `node n8n/run-cli.mjs` in n8n's working directory, and that command has to find this repo.

n8n 2 blocks the Execute Command node by default, and it limits file writes to `~/.n8n-files`. This workflow needs both the command node and a write of `.n8n-topic` in the repo root. From the repo root, start n8n 2 like this:

```bash
NODES_EXCLUDE='["n8n-nodes-base.localFileTrigger"]' N8N_RESTRICT_FILE_ACCESS_TO="$PWD" npx n8n
```

PowerShell:

```powershell
$env:NODES_EXCLUDE = '["n8n-nodes-base.localFileTrigger"]'
$env:N8N_RESTRICT_FILE_ACCESS_TO = (Get-Location).Path
npx n8n
```

That still listens on localhost. It only allows this local workflow to run the CLI and write the topic file in this folder.

## Set the webhook header token

The Webhook node requires Header Auth. The workflow file names a credential, `Research script webhook`. It does not contain the token.

1. In n8n, open **Credentials** and create a **Header Auth** credential.
2. Name it `Research script webhook`.
3. Set **Name** to `X-Research-Token`.
4. Set **Value** to a long random token that you generate on this machine. Do not commit that token, and do not paste it into `workflow.json`.
5. Open the imported workflow, open the **Webhook** node, and attach that credential if n8n asks you to pick one.

A request without that header is rejected. Manual runs from the editor do not use the webhook.

## Import the workflow

1. In n8n, open **Workflows** and choose **Import from File**.
2. Select `n8n/workflow.json`.
3. Open the **Resolve Topic** node. Replace `YOUR_GOOGLE_SHEETS_ID` with the spreadsheet id. Change `Sheet1` if your tab has another name.
4. Open **Mark Approved** and **Mark Rejected**. Attach a Google Sheets credential that can edit that sheet. The CLI still appends the original row with its own service account. These two nodes only change `status` later, matched on `runId`.
5. Confirm the **Webhook** node uses Header Auth and the `Research script webhook` credential.
6. Keep the workflow inactive until the sheet id, the Sheets credential, and the webhook token are set.

## Topic checks

**Resolve Topic** trims the topic, rejects an empty topic, rejects a topic longer than 120 characters, and rejects control characters and these shell characters: `` ` ``, `$`, `;`, `|`, `&`, `>`, `<`, `\`, `"`, `'`, and newlines.

The workflow then writes the topic to `.n8n-topic`. That file is gitignored. `node n8n/run-cli.mjs` reads the file, checks it again, and starts `npm run run` with the topic in the `TOPIC` environment variable. The shell command itself stays fixed. The CLI uses `--topic` when you pass it, and otherwise reads `TOPIC`.

Run one execution at a time. Each run writes the same `.n8n-topic` file.

## Run it

Manual run: open the workflow and click **Execute workflow**. The topic falls back to `graphics cards` unless you change that string in **Resolve Topic**.

Webhook run, after you activate the workflow. Replace `YOUR_WEBHOOK_TOKEN` with the header value from the credential:

```bash
curl -X POST http://localhost:5678/webhook/research-script \
  -H "Content-Type: application/json" \
  -H "X-Research-Token: YOUR_WEBHOOK_TOKEN" \
  -d "{\"topic\":\"graphics cards\"}"
```

The webhook answers as soon as the run is accepted. The approval happens inside the execution, not in that HTTP response.

While you are testing and the workflow is not active, n8n uses the test URL shown on the Webhook node, usually `http://localhost:5678/webhook-test/research-script`, and only while **Listen for test event** is on. The test URL also requires the header.

## What the person sees

If QA passes, the row is already in the sheet with status `PENDING_APPROVAL`. The **Human Approval** Wait node then shows a form with the topic, hook, and QA note. The decision is **Approve** or **Reject**.

- **Approve** updates that `runId` to `APPROVED`.
- **Reject** updates that `runId` to `REJECTED`.

The form URL is on the waiting execution in n8n. Open that execution, then open the resume link.

If QA fails, the execution ends on **QA Failed**. Nothing is approved. The CLI has already written the row with status `QA_FAILED` and the failed checks in `qaNotes`.

Any other status ends on **Unexpected Status** and does not change the sheet.

## Sheet columns the update expects

`runId` and `status` must be the header names in row 1. The CLI writes those names. See the main README for the full header row.
