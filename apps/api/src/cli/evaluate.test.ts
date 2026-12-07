import assert from "node:assert/strict";
import { test } from "node:test";
import { runEvaluation } from "./evaluate.ts";

const jd = "Senior engineer. Must know TypeScript and Postgres.";

test("runEvaluation captures each failure kind and keeps going", async () => {
  const run = async (input: any): Promise<any> => {
    if (input.days === 2) return new Promise(() => {}); // never finishes
    if (input.days === 3) throw new Error("MODEL_UNAVAILABLE");
    throw new Error("boom");
  };
  const results = await runEvaluation(
    [
      { id: "a", jd, url: "x.com" }, // no days
      { id: "b", jd, url: "x.com", days: 2 },
      { id: "b", jd, url: "x.com", days: 3 },
      { id: "c", jd, url: "x.com", days: 4 },
    ],
    run,
    50,
  );
  assert.deepEqual(
    results.map((r) => [r.id, r.status, r.error]),
    [
      ["a", "failed", "BAD_CASE_INPUT"],
      ["b", "failed", "TIMEOUT"],
      ["b-2", "failed", "MODEL_UNAVAILABLE"],
      ["c", "failed", "INTERNAL_ERROR"],
    ],
  );
});
