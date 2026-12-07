import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCoverage, companyName } from "./runPipeline.ts";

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
