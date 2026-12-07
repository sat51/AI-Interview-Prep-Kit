import assert from "node:assert/strict";
import { test } from "node:test";
import { generateFlashcards } from "./generateFlashcards.ts";
import { type Question, type Requirement } from "../contract.ts";

const reqs: Requirement[] = [
  { id: "r1", text: "React state management", kind: "technical", priority: "must" },
];

const questions: Question[] = [
  {
    id: "q1",
    category: "technical",
    prompt: "How does React reconciliation work under the hood?",
    difficulty: 2,
    requirement_ids: ["r1"],
    rationale: "Tests deep mental model of the virtual DOM.",
    round: null,
    origin: "generated",
    edited: false,
    pinned: false,
    gen: null,
  },
];

test("generateFlashcards produces valid flashcards via model output", async () => {
  const mockResponse = {
    flashcards: [
      {
        front: "What is reconciliation in React?",
        back: "The diffing algorithm React uses to update the DOM efficiently.",
        requirement_ids: ["r1"],
      },
    ],
  };

  const res = await generateFlashcards(reqs, questions, 1, mockResponse);
  assert.equal(res.flashcards.length, 1);
  assert.equal(res.flashcards[0]!.id, "f1");
  assert.equal(res.flashcards[0]!.origin, "generated");
  assert.deepEqual(res.flashcards[0]!.requirement_ids, ["r1"]);
  assert.equal(res.id_seq, 2);
});

test("generateFlashcards falls back in code when model fails", async () => {
  // Trigger failure by giving invalid mock payload
  const badMock = { invalid: "payload" };

  const res = await generateFlashcards(reqs, questions, 10, badMock);
  assert.equal(res.flashcards.length, 1);
  assert.equal(res.flashcards[0]!.id, "f10");
  assert.equal(res.flashcards[0]!.origin, "fallback");
  assert.ok(res.flashcards[0]!.front.includes("reconciliation"));
  assert.equal(res.flashcards[0]!.back, questions[0]!.rationale);
  assert.deepEqual(res.flashcards[0]!.requirement_ids, ["r1"]);
  assert.equal(res.id_seq, 11);
});
