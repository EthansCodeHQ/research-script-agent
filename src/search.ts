import { SearchSourceSchema, formatZodError, type SearchSource } from "./schema.js";

const USER_AGENT =
  "research-script-agent/0.1 (educational CLI; +https://www.mediawiki.org/wiki/API:Etiquette)";
const MAX_SOURCES = 5;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export async function searchTopic(
  topic: string,
  options?: { fetchImpl?: FetchLike },
): Promise<SearchSource[]> {
  const trimmed = topic.trim();
  if (!trimmed) {
    throw new Error("Topic is empty.");
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const failures: string[] = [];
  const [wiki, duckDuckGo] = await Promise.all([
    fetchWikipedia(trimmed, fetchImpl).catch((error: unknown) => {
      failures.push(errorText(error));
      return [];
    }),
    fetchDuckDuckGo(trimmed, fetchImpl).catch((error: unknown) => {
      failures.push(errorText(error));
      return [];
    }),
  ]);

  const sources = dedupe([...wiki, ...duckDuckGo]);
  if (sources.length === 0) {
    const detail = failures.length > 0 ? ` ${failures.join(" ")}` : "";
    throw new Error(`No usable web sources found for "${trimmed}".${detail}`.trim());
  }

  const parsed = SearchSourceSchema.array().safeParse(sources);
  if (!parsed.success) {
    throw new Error(`Search results failed validation: ${formatZodError(parsed.error)}`);
  }
  return parsed.data;
}

async function fetchWikipedia(topic: string, fetchImpl: FetchLike): Promise<SearchSource[]> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("list", "search");
  url.searchParams.set("srsearch", topic);
  url.searchParams.set("srlimit", String(MAX_SOURCES));
  url.searchParams.set("utf8", "1");
  url.searchParams.set("format", "json");
  const payload = await fetchJson(url, fetchImpl, "Wikipedia");
  return sourcesFromWikipedia(payload);
}

async function fetchDuckDuckGo(topic: string, fetchImpl: FetchLike): Promise<SearchSource[]> {
  const url = new URL("https://api.duckduckgo.com/");
  url.searchParams.set("q", topic);
  url.searchParams.set("format", "json");
  url.searchParams.set("no_html", "1");
  url.searchParams.set("no_redirect", "1");
  url.searchParams.set("skip_disambig", "1");
  const payload = await fetchJson(url, fetchImpl, "DuckDuckGo");
  return sourcesFromDuckDuckGo(payload, topic);
}

function sourcesFromWikipedia(payload: unknown): SearchSource[] {
  const results = wikipediaResults(payload);
  const sources: SearchSource[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const record = item as { title?: unknown; snippet?: unknown };
    if (typeof record.title !== "string" || typeof record.snippet !== "string") continue;
    const source = acceptSource({
      title: cleanText(record.title),
      url: wikipediaUrl(record.title),
      snippet: cleanText(record.snippet),
    });
    if (source) sources.push(source);
  }
  return sources;
}

function wikipediaResults(payload: unknown): unknown[] {
  if (!payload || typeof payload !== "object") return [];
  const search = (payload as { query?: { search?: unknown } }).query?.search;
  return Array.isArray(search) ? search : [];
}

function wikipediaUrl(title: string): string {
  const slug = encodeURIComponent(title.trim().replace(/ /g, "_"));
  return `https://en.wikipedia.org/wiki/${slug}`;
}

function sourcesFromDuckDuckGo(payload: unknown, topic: string): SearchSource[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as {
    Heading?: unknown;
    AbstractText?: unknown;
    AbstractURL?: unknown;
    RelatedTopics?: unknown;
  };
  const sources: SearchSource[] = [];

  if (typeof record.AbstractURL === "string" && typeof record.AbstractText === "string") {
    const title =
      typeof record.Heading === "string" && record.Heading.trim() ? record.Heading : topic;
    const source = acceptSource({
      title: cleanText(title),
      url: record.AbstractURL,
      snippet: cleanText(record.AbstractText),
    });
    if (source) sources.push(source);
  }

  for (const item of flattenRelated(record.RelatedTopics)) {
    if (!item.text || !item.url) continue;
    const [title, snippet] = splitRelatedText(item.text);
    const source = acceptSource({ title, url: item.url, snippet });
    if (source) sources.push(source);
  }

  return sources;
}

function flattenRelated(value: unknown): Array<{ text?: string; url?: string }> {
  if (!Array.isArray(value)) return [];
  const items: Array<{ text?: string; url?: string }> = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { Text?: unknown; FirstURL?: unknown; Topics?: unknown };
    if (typeof record.Text === "string" || typeof record.FirstURL === "string") {
      items.push({
        text: typeof record.Text === "string" ? record.Text : undefined,
        url: typeof record.FirstURL === "string" ? record.FirstURL : undefined,
      });
    }
    if (Array.isArray(record.Topics)) {
      items.push(...flattenRelated(record.Topics));
    }
  }
  return items;
}

function splitRelatedText(text: string): [string, string] {
  const cleaned = cleanText(text);
  const separator = cleaned.indexOf(" - ");
  if (separator === -1) return [cleaned.slice(0, 120), cleaned];
  const title = cleaned.slice(0, separator).trim();
  const snippet = cleaned.slice(separator + 3).trim();
  return [title || cleaned.slice(0, 120), snippet || cleaned];
}

function acceptSource(input: { title: string; url: string; snippet: string }): SearchSource | undefined {
  const parsed = SearchSourceSchema.safeParse({
    title: input.title.trim().slice(0, 200),
    url: input.url.trim(),
    snippet: input.snippet.trim().slice(0, 500),
  });
  return parsed.success ? parsed.data : undefined;
}

function dedupe(sources: SearchSource[]): SearchSource[] {
  const seen = new Set<string>();
  const unique: SearchSource[] = [];
  for (const source of sources) {
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    unique.push(source);
    if (unique.length >= MAX_SOURCES) break;
  }
  return unique;
}

async function fetchJson(url: URL, fetchImpl: FetchLike, label: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new Error(`${label} search failed: ${errorText(error)}`);
  }
  if (!response.ok) {
    throw new Error(`${label} search failed (${response.status}).`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`${label} search returned invalid JSON.`);
  }
}

function cleanText(value: string): string {
  const withoutTags = value.replace(/<[^>]*>/g, " ");
  return decodeEntities(withoutTags).replace(/\s+/g, " ").trim();
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (match, digits: string) => {
      const code = Number(digits);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    })
    .replace(/&amp;/g, "&");
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, " ").slice(0, 300);
}
