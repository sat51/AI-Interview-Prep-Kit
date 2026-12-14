import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { generateQuestions } from "./generateQuestions.ts";
import { type Requirement } from "../contract.ts";
import { type QuestionBatch } from "./planQuestionBatches.ts";

test("generateQuestions coverage loop and fallback", async () => {
  const reqs: Requirement[] = [
    { id: "r1", text: "Must have A", kind: "technical", priority: "must" },
    { id: "r2", text: "Must have B", kind: "technical", priority: "must" },
  ];

  const batches: QuestionBatch[] = [{
    category: "technical",
    requirement_ids: ["r1", "r2"],
    batch: "tech",
    round: null,
    targetCount: 2
  }];

  // Mock response that only covers r1, never r2
  const mockResponse = {
    questions: [
      { prompt: "Q for r1", difficulty: 2, requirement_ids: ["r1"], rationale: "r1 only" }
    ]
  };

  const result = await generateQuestions(reqs, batches, 1, mockResponse);

  // Should have questions from 3 passes plus 1 fallback for r2
  // Pass 1: 1 question (r1)
  // Pass 2: 1 question (r1)
  // Pass 3: 1 question (r1)
  // Fallback: 1 question (r2)
  const fallback = result.questions.find(q => q.origin === "fallback");
  assert.ok(fallback, "Should have a fallback question");
  assert.ok(fallback.prompt.includes("Must have B"), "Fallback should quote requirement text");
  assert.deepEqual(fallback.requirement_ids, ["r2"]);

  const generatedCount = result.questions.filter(q => q.origin === "generated").length;
  assert.equal(generatedCount, 3, "Should have 3 generated questions (one per pass)");
  assert.equal(result.passes, 3);
});

// Keep test answers out of the real .llm-cache.
process.env.LLM_CACHE_DIR = mkdtempSync(join(tmpdir(), "llm-cache-test-"));
after(() => rmSync(process.env.LLM_CACHE_DIR!, { recursive: true, force: true }));

test("prompts carry requirement ids, and only company-fit prompts carry the research", async (t) => {
  t.after(() => delete process.env.GEMINI_API_KEY);
  process.env.GEMINI_API_KEY = "g";
  const sent: { system: string; user: string }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    const system: string = body.system_instruction.parts[0].text;
    sent.push({ system, user: body.contents[0].parts[0].text });
    // Like a real model: it can only tag ids it finds in the prompt.
    const requirement_ids = [...system.matchAll(/^(r\d+): /gm)].map((m) => m[1]);
    const text = JSON.stringify({ questions: [{ prompt: "Q", difficulty: 2, requirement_ids, rationale: "" }] });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
  });
  const reqs: Requirement[] = [
    { id: "r1", text: "Must have A", kind: "technical", priority: "must" },
    { id: "r2", text: "Must have B", kind: "technical", priority: "must" },
  ];
  const batches: QuestionBatch[] = [
    { category: "technical", requirement_ids: ["r1"], batch: "technical:r1", round: null, targetCount: 1 },
    { category: "technical", requirement_ids: ["r2"], batch: "technical:r2", round: null, targetCount: 1 },
    { category: "company-fit", requirement_ids: [], batch: "company-fit:general", round: null, targetCount: 2 },
  ];

  const result = await generateQuestions(reqs, batches, 1, undefined, "Acme builds rockets");
  assert.equal(result.passes, 1);
  assert.equal(result.questions.some((q) => q.origin === "fallback"), false);
  assert.deepEqual(result.questions.map((q) => q.requirement_ids), [["r1"], ["r2"], ["r1", "r2"]]);
  assert.deepEqual(sent.map((s) => s.user.includes("Acme builds rockets")), [false, false, true]);
  assert.ok(sent.every((s) => !s.system.includes("Acme")), "scraped text stays out of the system prompt");

  await generateQuestions(reqs, batches, 1);
  assert.match(sent.at(-1)!.user, /No company research is available/);
});
