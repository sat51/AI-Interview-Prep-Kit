import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeInput } from "./normalizeInput.ts";

test("normalizeInput canonicalizes a scheme-less URL and trims JD", () => {
  const result = normalizeInput({
    jd: "  Senior Backend Engineer  \n\nMust know TypeScript.  ",
    company_url: "gitlab.com",
    days: 14,
  });

  assert.equal(result.jd, "Senior Backend Engineer  \n\nMust know TypeScript.");
  assert.equal(result.company_url, "https://gitlab.com/");
  assert.equal(result.days, 14);
});

test("normalizeInput accepts valid days at the lower and upper bounds", () => {
  const day1 = normalizeInput({ jd: "Engineering Role", company_url: null, days: 1 });
  assert.equal(day1.days, 1);
  assert.equal(day1.company_url, null);

  const day365 = normalizeInput({ jd: "Engineering Role", company_url: "https://example.com/jobs", days: 365 });
  assert.equal(day365.days, 365);
  assert.equal(day365.company_url, "https://example.com/jobs");
});

test("normalizeInput rejects days = 0", () => {
  assert.throws(
    () => normalizeInput({ jd: "Role", company_url: "example.com", days: 0 }),
    /days must be an integer 1\.\.365/,
  );
});

test("normalizeInput rejects days = 1.5", () => {
  assert.throws(
    () => normalizeInput({ jd: "Role", company_url: "example.com", days: 1.5 }),
    /days must be an integer 1\.\.365/,
  );
});

test("normalizeInput rejects days = 366", () => {
  assert.throws(
    () => normalizeInput({ jd: "Role", company_url: "example.com", days: 366 }),
    /days must be an integer 1\.\.365/,
  );
});
