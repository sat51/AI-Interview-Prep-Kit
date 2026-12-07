import assert from "node:assert/strict";
import { test } from "node:test";
import { extractRequirements } from "./extractRequirements.ts";

test("extractRequirements deduplication and anti-invention guard", async () => {
    const jd = "We are looking for a Senior Backend Engineer proficient in TypeScript and Node.js.";

    // Mock response
    const mockResponse = {
        title: "Senior Backend Engineer",
        seniority: "senior",
        responsibilities: ["Develop backend"],
        requirements: [
            { text: "Proficient in TypeScript", kind: "technical", priority: "must" },
            { text: "Proficient in TypeScript", kind: "technical", priority: "must" }, // Duplicate
            { text: "Must love bananas", kind: "domain", priority: "must" }, // Should be dropped (anti-invention)
            { text: "Node.js expertise", kind: "technical", priority: "must" },
        ]
    };

    const result = await extractRequirements(jd, mockResponse);

    // Should have 2 requirements (TypeScript, Node.js) - Banana dropped, Duplicate collapsed
    assert.equal(result.requirements.length, 2);
    assert.equal(result.requirements[0]!.text, "Proficient in TypeScript");
    assert.equal(result.requirements[1]!.text, "Node.js expertise");
    assert.equal(result.requirements[0]!.id, "r1");
    assert.equal(result.requirements[1]!.id, "r2");
});
