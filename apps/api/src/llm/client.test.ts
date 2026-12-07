import { z } from "zod";
import { complete } from "./client.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

// Keep test answers out of the real .llm-cache.
process.env.LLM_CACHE_DIR = mkdtempSync(join(tmpdir(), "llm-cache-test-"));
after(() => rmSync(process.env.LLM_CACHE_DIR!, { recursive: true, force: true }));

const schema = z.object({ foo: z.string() });

// Since we cannot run live API calls easily without an API key,
// and tests should run offline, this test verifies the client structure
// but would fail on the API call.
// We should structure client.ts to allow mocking the fetch for testing.

test("client verifies placeholder schema", async () => {
    // This will fail because API_KEY is unset and it calls fetch
    await assert.rejects(complete({
        system: "You are a JSON assistant",
        user: "Return {'foo': 'bar'}",
        schema,
        stage: "test"
    }), /GEMINI_API_KEY unset/);
});

test("a Gemini failure falls back to Groq, and both failing is MODEL_UNAVAILABLE", async (t) => {
  t.after(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.LLM_FALLBACK_PROVIDER;
  });
  process.env.GEMINI_API_KEY = "g";
  process.env.GROQ_API_KEY = "q";
  process.env.LLM_FALLBACK_PROVIDER = "groq";
  let groqUp = true;
  t.mock.method(globalThis, "fetch", async (url: string) =>
    url.includes("groq.com") && groqUp
      ? new Response(JSON.stringify({ choices: [{ message: { content: '{"foo":"bar"}' } }] }))
      : new Response("bad key", { status: 400 }),
  );
  const call = () => complete({ system: "s", user: `fallback ${Math.random()}`, schema, stage: "test" });
  assert.deepEqual(await call(), { foo: "bar" });
  groqUp = false;
  await assert.rejects(call(), /MODEL_UNAVAILABLE/);
});

test("Gemini receives the schema as plain JSON Schema", async (t) => {
  t.after(() => delete process.env.GEMINI_API_KEY);
  process.env.GEMINI_API_KEY = "g";
  let sent: any;
  t.mock.method(globalThis, "fetch", async (_url: string, init: any) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"foo":"bar"}' }] } }] }));
  });
  const coerced = z.object({ foo: z.string(), n: z.coerce.number().transform(Math.round).optional() });
  await complete({ system: "s", user: `schema ${Math.random()}`, schema: coerced, stage: "test" });
  const js = sent.generationConfig.responseJsonSchema;
  assert.equal(sent.generationConfig.responseSchema, undefined);
  assert.equal(js.type, "object");
  assert.equal(js.properties.foo.type, "string");
});

test("a valid answer is cached, so the same prompt does not call the model twice", async (t) => {
  t.after(() => delete process.env.GEMINI_API_KEY);
  process.env.GEMINI_API_KEY = "g";
  const fetchMock = t.mock.method(globalThis, "fetch", async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"foo":"cached"}' }] } }] })),
  );
  const opts = { system: "s", user: `cache ${Math.random()}`, schema, stage: "test" };
  assert.deepEqual(await complete(opts), { foo: "cached" });
  assert.deepEqual(await complete(opts), { foo: "cached" });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("a mock response wins over the cache", async () => {
  assert.deepEqual(await complete({ system: "s", user: "x", schema, stage: "test" }, { foo: "mock" }), { foo: "mock" });
});
