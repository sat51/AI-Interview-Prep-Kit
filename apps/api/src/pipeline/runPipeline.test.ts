import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildCoverage, companyName, companyResearch, runPipeline } from "./runPipeline.ts";

test("companyName prefers the site's own spelling, else the domain", () => {
  assert.equal(companyName("https://about.gitlab.com/", "GitLab: The DevSecOps Platform"), "GitLab");
  assert.equal(companyName("https://posthog.com/", "PostHog - How developers build successful products"), "PostHog");
  assert.equal(companyName("https://www.acme.io/", "Welcome!"), "Acme");
  assert.equal(companyName("https://acme.io/", null), "Acme");
  assert.equal(companyName(null), "Unknown company");
});

test("buildCoverage reports real passes, uncovered nice-to-haves and fallback questions", () => {
  const reqs: any[] = [
    { id: "r1", text: "A", kind: "technical", priority: "must" },
    { id: "r2", text: "B", kind: "technical", priority: "must" },
    { id: "r3", text: "C", kind: "technical", priority: "nice" },
  ];
  const qs: any[] = [
    { id: "q1", requirement_ids: ["r1"], origin: "generated" },
    { id: "q2", requirement_ids: ["r2"], origin: "fallback" },
  ];
  assert.deepEqual(buildCoverage(reqs, qs, 3), {
    passes: 3,
    covered_requirement_ids: ["r1", "r2"],
    uncovered_requirement_ids: ["r3"],
    fallback_question_ids: ["q2"],
  });
});

// Keep test answers out of the real .llm-cache.
process.env.LLM_CACHE_DIR = mkdtempSync(join(tmpdir(), "llm-cache-test-"));
after(() => rmSync(process.env.LLM_CACHE_DIR!, { recursive: true, force: true }));

test("companyResearch is empty when nothing was found", () => {
  const brief = { summary: "Site unreachable.", url_unreachable: true, no_hiring_page: true, no_discussion: true };
  assert.equal(companyResearch("Acme", brief, null, null, []), "");
});

test("runPipeline passes the crawled site to the company questions and yields a valid kit", async (t) => {
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/" ? 200 : 404, { "content-type": "text/html" });
    res.end(`<title>Acme</title><p>Acme builds reusable rockets. ${"We like rockets. ".repeat(20)}</p>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.close();
    delete process.env.GEMINI_API_KEY;
  });
  process.env.GEMINI_API_KEY = "g";
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

  const realFetch = globalThis.fetch;
  const companyPrompts: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const target = String(input);
    if (target.startsWith(url)) return realFetch(input, init);
    if (!target.includes("generativelanguage")) return new Response("offline", { status: 503 }); // search
    const body = JSON.parse(init.body);
    const system: string = body.system_instruction.parts[0].text;
    let answer: any;
    if (system.startsWith("Extract job title")) {
      answer = {
        title: "Engineer", seniority: "mid", responsibilities: [],
        requirements: [{ text: "TypeScript", kind: "technical", priority: "must" }],
      };
    } else if (system.startsWith("Generate")) {
      if (system.includes("Category: company-fit")) companyPrompts.push(body.contents[0].parts[0].text);
      const requirement_ids = [...system.matchAll(/^(r\d+): /gm)].map((m) => m[1]);
      answer = { questions: [{ prompt: "Q", difficulty: 2, requirement_ids, rationale: "" }] };
    } else if (system.startsWith("Summarize")) {
      answer = { summary: "Acme is a rocket company." };
    } else {
      answer = { flashcards: [{ front: "F", back: "B", requirement_ids: ["r1"] }] };
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }));
  });

  const kit = await runPipeline({ jd: "Must know TypeScript.", company_url: url, days: 2 }, { allowPrivateHosts: true });
  assert.equal(companyPrompts.length, 1);
  assert.match(companyPrompts[0]!, /Acme builds reusable rockets/);
  assert.equal(kit.company_brief, "Acme is a rocket company. No public hiring process found. No public discussion found.");
  assert.match(companyPrompts[0]!, /Brief: Acme is a rocket company/);
  assert.deepEqual(kit.coverage.fallback_question_ids, []);
  assert.equal(kit.coverage.passes, 1);
});
