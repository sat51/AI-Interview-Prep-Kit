import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { summariseCompany } from "./summariseCompany.ts";
import { deriveInterviewShape } from "./deriveInterviewShape.ts";

// Keep test answers out of the real .llm-cache.
process.env.LLM_CACHE_DIR = mkdtempSync(join(tmpdir(), "llm-cache-test-"));
after(() => rmSync(process.env.LLM_CACHE_DIR!, { recursive: true, force: true }));

test("summariseCompany handles degraded states honestly", async () => {
  // Case 1: Unreachable site
  const brief1 = await summariseCompany(null, null, []);
  assert.equal(brief1.url_unreachable, true);
  assert.match(brief1.summary, /Site unreachable/);

  // Case 2: No hiring page
  const page = { url: "http://test", status: 200, contentType: "text/html", title: "Test", text: "Test", links: [], truncated: false };
  const brief2 = await summariseCompany(page, null, []);
  assert.equal(brief2.no_hiring_page, true);
  assert.match(brief2.summary, /No public hiring process found/);

  // Case 4: No discussion
  const brief3 = await summariseCompany(page, page, []);
  assert.equal(brief3.no_discussion, true);
  assert.match(brief3.summary, /No public discussion found/);
});

test("deriveInterviewShape returns null when hiring page is absent", async () => {
  const shape = await deriveInterviewShape(null);
  assert.equal(shape, null);
});

test("summariseCompany summarises whatever was found, and survives a model failure", async (t) => {
  t.after(() => delete process.env.GEMINI_API_KEY);
  process.env.GEMINI_API_KEY = "g";
  const prompts: string[] = [];
  let modelUp = true;
  t.mock.method(globalThis, "fetch", async (_url: string, init: any) => {
    prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
    return modelUp
      ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"summary":"Acme builds rockets."}' }] } }] }))
      : new Response("bad key", { status: 400 });
  });
  const page = (title: string, text: string) =>
    ({ url: "http://test", status: 200, contentType: "text/html", title, text, links: [], truncated: false });
  const about = page("Acme", "We build rockets");
  const hiring = page("Jobs", "Two interviews");
  const talk = { title: "Acme interview", url: "http://x", content: "It was fine", source: "tavily" as const };

  assert.equal(
    (await summariseCompany(about, null, [])).summary,
    "Acme builds rockets. No public hiring process found. No public discussion found.",
  );
  assert.equal(prompts[0], "About: We build rockets");
  assert.equal((await summariseCompany(about, hiring, [talk])).summary, "Acme builds rockets.");
  assert.equal(
    (await summariseCompany(null, null, [talk])).summary,
    "Acme builds rockets. Site unreachable. No public hiring process found.",
  );

  const calls = prompts.length;
  await summariseCompany(null, null, []);
  assert.equal(prompts.length, calls, "nothing found means no model call");

  modelUp = false;
  assert.equal(
    (await summariseCompany(page("Acme", "Different text"), hiring, [talk])).summary,
    "Summary unavailable. Sources found: Acme; Jobs; Acme interview.",
  );
});
