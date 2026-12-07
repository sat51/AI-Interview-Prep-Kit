import { z } from "zod";
import { extractBalancedJson } from "./extractJson.ts";
import { getCachedResponse, setCachedResponse } from "./cache.ts";

/**
 * Global queue to manage RPM/TPM limits.
 * Uses a timestamp-based window (60s).
 */
class RequestQueue {
  private queue: (() => Promise<void>)[] = [];
  private processing = false;
  private rpmLimit = 10;
  private tpmLimit = 250000;
  private windowStart = Date.now();
  private requestsInWindow = 0;
  private tokensInWindow = 0;

  async add<T>(
    fn: () => Promise<T>,
    estimatedTokens: number,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push(async () => {
        try {
          await this.wait(estimatedTokens);
          resolve(await fn());
        } catch (e) {
          reject(e);
        }
      });
      this.process();
    });
  }

  private async wait(tokens: number) {
    while (true) {
      const now = Date.now();
      if (now - this.windowStart > 60000) {
        this.windowStart = now;
        this.requestsInWindow = 0;
        this.tokensInWindow = 0;
      }

      if (
        this.requestsInWindow < this.rpmLimit * 0.85 &&
        this.tokensInWindow + tokens < this.tpmLimit * 0.85
      ) {
        this.requestsInWindow++;
        this.tokensInWindow += tokens;
        return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  private async process() {
    if (this.processing) return;
    this.processing = true;
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      await task();
    }
    this.processing = false;
  }
}

const queue = new RequestQueue();

type CompleteOptions<S extends z.ZodTypeAny> = {
  system: string;
  user: string;
  schema: S;
  stage: string;
};

// gemini-2.0-flash was shut down 2026-06-01; 3.8 Flash is Google's pick for new projects and has
// a free tier (ai.google.dev/gemini-api/docs/deprecations, /pricing).
const GEMINI_MODEL = "gemini-3.8-flash";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// Plan §4: 5 attempts, 1s/3s/9s/27s +/-20% jitter. Only 429, 5xx and network errors retry.
async function fetchWithBackoff(url: string, headers: Record<string, string>, body: any, attempt = 1): Promise<any> {
  let retryable = true;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (res.ok) return await res.json();
    retryable = res.status === 429 || res.status >= 500;
    throw new Error(`API_ERROR: ${res.status}`);
  } catch (e) {
    if (!retryable || attempt >= 5) throw e;
    const delay = Math.pow(3, attempt - 1) * 1000 * (0.8 + Math.random() * 0.4);
    await new Promise((r) => setTimeout(r, delay));
    return fetchWithBackoff(url, headers, body, attempt + 1);
  }
}

type Turn = { role: "user" | "model"; text: string };

// Groq's compound was decommissioned 2026-09-21 (console.groq.com/docs/deprecations).
// ponytail: gpt-oss-120b free tier is 8K TPM, so a fallback run is slow; it beats failing.
const GROQ_MODEL = "openai/gpt-oss-120b";

/** Gemini first; on any failure, the configured fallback; both down is MODEL_UNAVAILABLE. */
async function generateText(system: string, turns: Turn[], schema: z.ZodTypeAny): Promise<string> {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const res = await fetchWithBackoff(`${GEMINI_API_URL}?key=${geminiKey}`, {}, {
        contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        system_instruction: { parts: [{ text: system }] },
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) },
      });
      return res.candidates[0].content.parts[0].text;
    } catch (e) {
      if (process.env.LLM_FALLBACK_PROVIDER !== "groq") throw new Error("MODEL_UNAVAILABLE");
    }
  }
  const groqKey = process.env.GROQ_API_KEY;
  if (process.env.LLM_FALLBACK_PROVIDER !== "groq" || !groqKey) throw new Error("MODEL_UNAVAILABLE");
  try {
    const res = await fetchWithBackoff("https://api.groq.com/openai/v1/chat/completions", { Authorization: `Bearer ${groqKey}` }, {
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: `${system}\nRespond with JSON only.` },
        ...turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text })),
      ],
      response_format: { type: "json_object" },
    });
    return res.choices[0].message.content;
  } catch {
    throw new Error("MODEL_UNAVAILABLE");
  }
}

export async function complete<S extends z.ZodTypeAny>(
  opts: CompleteOptions<S>,
  mockResponse?: any,
): Promise<z.infer<S>> {
  const apiKey = process.env.GEMINI_API_KEY;
  const hasFallback = process.env.LLM_FALLBACK_PROVIDER === "groq" && !!process.env.GROQ_API_KEY;
  if (!apiKey && !hasFallback && !mockResponse) throw new Error("GEMINI_API_KEY unset");

  // A mock wins over the cache, so a cached live answer can never leak into a test.
  if (mockResponse) return opts.schema.parse(mockResponse);

  const cached = await getCachedResponse(GEMINI_MODEL, opts.system, opts.user);
  if (cached) {
    try {
      return opts.schema.parse(JSON.parse(cached));
    } catch {} // a corrupt or outdated entry is ignored and overwritten
  }

  // Only JSON that passed the schema is cached, so a bad answer is never replayed.
  const keep = async (json: string) => {
    const parsed = opts.schema.parse(JSON.parse(json));
    await setCachedResponse(GEMINI_MODEL, opts.system, opts.user, json);
    return parsed;
  };

  return queue.add(async () => {
    const turns: Turn[] = [{ role: "user", text: opts.user }];
    let text = await generateText(opts.system, turns, opts.schema);

    // JSON Repair logic
    try {
      return await keep(text);
    } catch {
      const extracted = extractBalancedJson(text);
      if (extracted) {
        try {
          return await keep(extracted);
        } catch {}
      }

      // Perform one repair call if extraction failed
      text = await generateText(opts.system, [...turns, { role: "model", text }, { role: "user", text: "Repair this JSON." }], opts.schema);
      const extracted2 = extractBalancedJson(text);
      if (!extracted2) throw new Error("JSON_REPAIR_FAILED");
      return await keep(extracted2);
    }
  }, 2000); // placeholder tokens
}
