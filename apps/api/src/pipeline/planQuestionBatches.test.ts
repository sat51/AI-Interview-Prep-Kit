import assert from "node:assert/strict";
import { test } from "node:test";
import { planQuestionBatches } from "./planQuestionBatches.ts";
import { type Requirement } from "../contract.ts";

test("planQuestionBatches generates batches correctly", () => {
  const reqs: Requirement[] = [
    { id: "r1", text: "TypeScript expertise", kind: "technical", priority: "must" },
    { id: "r2", text: "Distributed systems scale", kind: "technical", priority: "must" },
    { id: "r3", text: "Teamwork", kind: "behavioural", priority: "must" },
    { id: "r4", text: "Industry knowledge", kind: "domain", priority: "must" },
  ];

  // 1. Junior JD, no scale words
  const batches1 = planQuestionBatches(reqs.filter(r => r.id !== "r2"), "junior");
  assert.equal(batches1.some(b => b.category === "system-design"), false);

  // 2. Senior JD
  const batches2 = planQuestionBatches(reqs, "senior");
  assert.equal(batches2.some(b => b.category === "system-design"), true);

  // 3. Junior JD but with scale words
  const batches3 = planQuestionBatches(reqs, "junior");
  assert.equal(batches3.some(b => b.category === "system-design"), true);

  // 4. Shape rounds injection
  const shape = { stages: ["Technical Screen", "Culture Fit"], signals: [] };
  const batches4 = planQuestionBatches([], "junior", shape);
  assert.equal(batches4.some(b => b.round === "Technical Screen"), true);
  assert.equal(batches4.some(b => b.round === "Culture Fit"), true);
});
