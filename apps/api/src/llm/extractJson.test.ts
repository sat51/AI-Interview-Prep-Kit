import assert from "node:assert/strict";
import { test } from "node:test";
import { extractBalancedJson } from "./extractJson.ts";

test("extractBalancedJson extracts a simple JSON object", () => {
  assert.equal(extractBalancedJson('{"a":1}'), '{"a":1}');
});

test("extractBalancedJson extracts JSON from preamble", () => {
  assert.equal(extractBalancedJson('Here is the JSON: {"a":1}'), '{"a":1}');
});

test("extractBalancedJson extracts JSON from markdown fence", () => {
  assert.equal(extractBalancedJson('```json\n{"a":1}\n```'), '{"a":1}');
});

test("extractBalancedJson handles nested objects", () => {
  assert.equal(extractBalancedJson('{"a":{"b":1}}'), '{"a":{"b":1}}');
});

test("extractBalancedJson ignores braces in strings", () => {
  assert.equal(extractBalancedJson('{"a":"{not real}"}'), '{"a":"{not real}"}');
});

test("extractBalancedJson handles array", () => {
  assert.equal(extractBalancedJson('[{"a":1}, {"b":2}]'), '[{"a":1}, {"b":2}]');
});
