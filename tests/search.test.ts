import assert from "node:assert/strict";
import test from "node:test";
import { createDryRunFetch } from "../src/fixtures.js";
import { SearchSourceSchema } from "../src/schema.js";
import { searchTopic, type FetchLike } from "../src/search.js";

test("search merges Wikipedia and DuckDuckGo into validated sources", async () => {
  const sources = await searchTopic("AI automation for small businesses", {
    fetchImpl: createDryRunFetch("AI automation for small businesses"),
  });

  assert.deepEqual(
    sources.map((source) => source.url),
    [
      "https://en.wikipedia.org/wiki/Workflow",
      "https://en.wikipedia.org/wiki/Small_business",
      "https://en.wikipedia.org/wiki/Automation",
    ],
  );
  assert.equal(sources[0]?.snippet, "A workflow is a repeatable sequence of tasks.");
  for (const source of sources) {
    assert.deepEqual(SearchSourceSchema.parse(source), source);
  }
});

test("search keeps DuckDuckGo results when Wikipedia fails", async () => {
  const fetchImpl: FetchLike = async (input) => {
    const url = input instanceof URL ? input.href : String(input);
    if (url.includes("wikipedia.org")) {
      return new Response("unavailable", { status: 503 });
    }
    return new Response(
      JSON.stringify({
        Heading: "",
        AbstractText: "",
        AbstractURL: "",
        RelatedTopics: [
          {
            Name: "Automation",
            Topics: [
              {
                Text: "Automation - Tools that carry out repeatable work.",
                FirstURL: "https://en.wikipedia.org/wiki/Automation",
              },
            ],
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const sources = await searchTopic("automation", { fetchImpl });
  assert.equal(sources.length, 1);
  assert.equal(sources[0]?.title, "Automation");
  assert.equal(sources[0]?.snippet, "Tools that carry out repeatable work.");
  assert.equal(sources[0]?.url, "https://en.wikipedia.org/wiki/Automation");
});

test("search reports a readable error when every source fails", async () => {
  await assert.rejects(
    () =>
      searchTopic("automation", {
        fetchImpl: async () => new Response("nope", { status: 500 }),
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /No usable web sources found for "automation"/);
      assert.match(error.message, /Wikipedia search failed \(500\)/);
      assert.match(error.message, /DuckDuckGo search failed \(500\)/);
      return true;
    },
  );
});
