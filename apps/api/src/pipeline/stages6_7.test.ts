import assert from "node:assert/strict";
import { test } from "node:test";
import { summariseCompany } from "./summariseCompany.ts";
import { deriveInterviewShape } from "./deriveInterviewShape.ts";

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
