# research-script-agent

A small command-line agent that researches a topic, drafts a short spoken script, checks the draft, and files it in a Google Sheet for a person to approve.

Search uses the public Wikipedia API, plus DuckDuckGo's instant-answer API when that API has a summary. Many ordinary topics get no DuckDuckGo summary. Wikipedia still returns pages, and those pages ground the draft. The draft comes from the Google Gemini API. Zod checks the shape. A deterministic QA pass then scores the script. A passing row is stored as `PENDING_APPROVAL`. A failing row is stored as `QA_FAILED`. n8n can wait for a person to mark a passing row `APPROVED` or `REJECTED`.

Dry-run uses built-in fixture pages, so you can try the whole path before you create any keys. It does not call Wikipedia, DuckDuckGo, Gemini, or Google Sheets.

```mermaid
flowchart LR
  Trigger[Trigger] --> Search[Search]
  Search --> Gemini[Gemini]
  Gemini --> Zod[Zod Check]
  Zod --> QA[Automated QA]
  QA --> Sheets[Google Sheets]
  Sheets --> Approval[n8n Human Approval]
```

QA that fails stops before the approval form. The sheet row stays `QA_FAILED`.

## Quick start

You need Node.js 20 or newer.

```bash
npm install
npm test
npm run run -- --topic "graphics cards" --dry-run
```

`npm test` compiles first, then runs Node's built-in test runner. The dry-run command compiles, then prints one JSON object. `status` is `PENDING_APPROVAL` for the built-in fixture. `qaNotes` starts with `PASS`. `qa` is the full check list. `elapsedMs` is the pipeline time inside the CLI, after TypeScript has compiled.

On Windows PowerShell the same commands work.

Stdout JSON from a successful command means the draft cleared Zod. On a live run it also means the row was appended, unless you passed `--skip-sheets`. `status` then tells you whether QA passed. A Zod failure, a search failure, or a sheet error exits with a message on stderr and prints no JSON.

## What you need for a live run

- A free Gemini API key
- A Google Sheet shared with a service account, unless you pass `--skip-sheets`

`--dry-run` needs neither. `--skip-sheets` needs the Gemini key and does not need the sheet.

## Set up a free Gemini key

1. Open [Google AI Studio API keys](https://aistudio.google.com/apikey).
2. Sign in with a Google account.
3. Choose **Create API key**.
4. Copy the key into `.env` as `GEMINI_API_KEY`.

The default model is `gemini-3.5-flash-lite`. Change `GEMINI_MODEL` if your key should call a different Gemini model. Google's free tier is enough for short drafts. A rate-limit or quota error means wait and run the command again.

A live run with only `GEMINI_API_KEY` set, and with Sheets skipped:

```bash
npm run run -- --topic "graphics cards" --skip-sheets
```

That command searches the web, calls Gemini, checks the JSON with Zod, runs QA, and prints the row. It does not write to Google Sheets. Add the Sheets settings when you want the row stored.

## Set up Google Sheets

The CLI signs in as a service account and appends one row. Share only the target sheet with that account. The token uses the Google Sheets scope, so it can edit sheets you have shared with the account.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project.
2. Go to **APIs & Services → Library**, search for **Google Sheets API**, and enable it.
3. Go to **IAM & Admin → Service Accounts** and create a service account. The name can be `research-script-agent`.
4. Open that service account, choose **Keys → Add key → Create new key → JSON**, and download the file.
5. Create a Google Sheet. In row 1, add these headers:

   `runId` | `createdAt` | `topic` | `hook` | `body` | `callToAction` | `estimatedSeconds` | `sourceUrls` | `status` | `qaNotes`

6. Copy the spreadsheet id from the sheet URL:

   `https://docs.google.com/spreadsheets/d/<THIS_PART>/edit`

   You can paste the full URL into `GOOGLE_SHEETS_ID`. The tool pulls the id out.

7. Click **Share** and add the service account email (`client_email` in the JSON file) as an **Editor**.
8. Copy `client_email` and `private_key` into `.env`. Delete the JSON file or keep it outside this folder. `.env`, `*.pem`, `*.key`, and `*service-account*.json` are gitignored.

If the tab is not named `Sheet1`, set `GOOGLE_SHEET_TAB`.

## Configure `.env`

```bash
cp .env.example .env
```

PowerShell:

```powershell
Copy-Item .env.example .env
```

```bash
GEMINI_API_KEY=your-key
GEMINI_MODEL=gemini-3.5-flash-lite
GOOGLE_SHEETS_ID=your-spreadsheet-id
GOOGLE_SERVICE_ACCOUNT_EMAIL=research-script-agent@your-project.iam.gserviceaccount.com
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nPASTE_KEY_HERE\n-----END PRIVATE KEY-----\n"
GOOGLE_SHEET_TAB=Sheet1
```

Keep `GOOGLE_PRIVATE_KEY` on one line, inside double quotes, with `\n` where the line breaks were. That is the same shape as `private_key` in the downloaded JSON.

`.env` stays on your machine.

## Live run

```bash
npm run run -- --topic "AI automation for small businesses"
```

The command searches, asks Gemini for JSON, checks that JSON with Zod, runs QA, appends the row, and prints the row plus `qa` and `elapsedMs`. Pass `--skip-sheets` to stop after QA and leave the sheet unchanged.

`sourceUrls` in the sheet is the URL list joined with newlines. `qaNotes` looks like `PASS (100/100): 5 checks passed.` or `FAIL (80/100): body: 12 words, expected 35-180`.

| QA result | Sheet `status` | What happens next |
| --- | --- | --- |
| All checks pass | `PENDING_APPROVAL` | A person can approve it in n8n |
| Any check fails | `QA_FAILED` | The row stays failed. n8n does not ask for approval |
| Person approves in n8n | `APPROVED` | n8n updates the existing `runId` |
| Person rejects in n8n | `REJECTED` | n8n updates the existing `runId` |

`PENDING_QA` is still a valid status for older rows. New runs leave QA before they write the row, so they use `PENDING_APPROVAL` or `QA_FAILED`.

## QA rules

The checks are local and deterministic. They do not call a model.

| Check | Pass when |
| --- | --- |
| Hook | 5–25 words, and no `TODO` or `Lorem ipsum` |
| Body | 35–180 words, and no placeholder text |
| Call to action | 4–25 words, and no placeholder text |
| `estimatedSeconds` | 15–90 seconds, and about 2–3.5 spoken words per second across hook, body, and call to action |
| `sourceUrls` | At least one `https://` URL, no duplicates, and each URL is one of the research hits when those hits were passed in |

The score is the percent of checks that passed.

## Human approval with n8n

Import `n8n/workflow.json` into a local n8n, started with `npx n8n` from this folder. No Docker. The steps, the webhook, and the Approve / Reject form are in [n8n/README.md](n8n/README.md).

The workflow validates the topic, runs the CLI with that topic in `TOPIC`, reads the JSON, and opens the form only when `status` is `PENDING_APPROVAL`. A `QA_FAILED` row ends on the QA-failed branch. The webhook requires a header token. Keep n8n on localhost.

## Time saved

The manual column is a planning estimate for one short script, done by a person who already knows the tools. It is not a stopwatch measurement. The live row is a verified run of `"graphics cards"` on `gemini-3.5-flash-lite`, with Sheets skipped. The dry-run row is labeled separately: it uses fixture pages and does not call Gemini, Wikipedia, DuckDuckGo, or Google Sheets.

| Step | Manual baseline (estimate) | Automated path |
| --- | --- | --- |
| Find a few sources | 15–25 minutes | Live Wikipedia search: **211 ms** for 5 sources |
| Draft a short script | 20–35 minutes | Gemini `gemini-3.5-flash-lite`: **1,256 ms**, 737 tokens, $0 on the free tier |
| Check length, pace, links, and placeholder text | 5–10 minutes | QA **100/100**, status `PENDING_APPROVAL` |
| Put the draft in a sheet | about 5 minutes | Skipped on this live check (`--skip-sheets`). Not timed. |
| Wait for a person to approve | a few minutes either way | n8n Wait form, then `APPROVED` or `REJECTED` |
| Until a reviewable row exists | about 45–75 minutes (estimate) | Live run, Sheets skipped: **1.47 s** total |
| Dry-run, fixtures only | same manual estimate | Dry-run pipeline `elapsedMs`: **24 ms**. The full `npm run run -- --topic "graphics cards" --dry-run` command, including the TypeScript compile, took **1.144 seconds**. This row is not a live Gemini timing. |

## How the code is split

| File | Job |
| --- | --- |
| `src/schema.ts` | Zod shapes for a search hit, a script draft, and a sheet row. Mapping a draft to a row runs QA first. |
| `src/search.ts` | Wikipedia and DuckDuckGo. Returns validated sources. |
| `src/llm.ts` | Gemini client. Swap providers by replacing this file. |
| `src/qa.ts` | Deterministic script checks and the pass/fail note. |
| `src/sheets.ts` | Service-account auth and a one-row append. |
| `src/cli.ts` | `npm run run -- --topic "..."`, plus `--dry-run` and `--skip-sheets`. Also reads `TOPIC` when `--topic` is omitted. Adds `qa` and `elapsedMs`. |
| `n8n/workflow.json` | Importable approval workflow. The webhook requires Header Auth. |
| `n8n/run-cli.mjs` | Fixed command used by n8n. Reads the validated topic file and sets `TOPIC`. |

The runtime dependency is `zod`. HTTP calls use Node's `fetch`. Sheet auth is a short JWT signed with Node's `crypto`.

## Security

Share only the one target sheet with the service account. Do not share a whole Drive folder, and do not give the account access to other sheets.

Keep `GEMINI_API_KEY`, `GOOGLE_PRIVATE_KEY`, and the downloaded service-account JSON out of git. Put them in `.env` on your machine. `.env`, `.env.*`, `*.pem`, `*.key`, and `*service-account*.json` are ignored. `.env.example` is the only env file that belongs in the repo, and it contains placeholders.

Run `npx n8n` on localhost. The webhook requires Header Auth. Create that credential in n8n and keep the token out of the workflow file. The steps are in [n8n/README.md](n8n/README.md).

The CLI trims `--topic`, rejects an empty topic, rejects a topic longer than 120 characters, and rejects control characters. n8n also rejects shell metacharacters and passes the topic through the `TOPIC` environment variable. The Execute Command node runs a fixed command, `node n8n/run-cli.mjs`.

## Checks

```bash
npm run typecheck
npm test
npm audit
```

## When something fails

- **GEMINI_API_KEY is missing.** Copy `.env.example` to `.env` and add the key, or export the variable before a live run.
- **No usable web sources.** Wikipedia and DuckDuckGo both returned nothing you can cite. Try a more specific topic.
- **Script draft failed validation.** Gemini's JSON missed a field, used a value that is not a URL, or sent a bad `estimatedSeconds`. The message names the field.
- **QA_FAILED.** The draft was stored, and `qaNotes` names the checks that failed. Fix the draft rules or run again. n8n will not ask for approval.
- **GOOGLE_PRIVATE_KEY could not be used to sign.** Put the key back in double quotes with `\n` between PEM lines.
- **Google auth failed** or **Google Sheets append failed.** Share the sheet with the service account email as Editor, and confirm the Sheets API is enabled. The text after the status code is Google's message.
