import assert from "node:assert/strict";
import { test } from "node:test";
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
