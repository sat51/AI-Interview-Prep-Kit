import { readFile, writeFile } from "node:fs/promises";
import { runPipeline } from "../pipeline/runPipeline.ts";
import { normalizeInput } from "../pipeline/normalizeInput.ts";
import { toAppendixA } from "../contract.ts";

/**
 * H4: batch evaluation CLI.
 * Input: a JSON array of cases `{ id, jd, url, days }`.
 * Output: a JSON array, one entry per case, in input order:
 *   { id, status: "ok", kit }  or  { id, status: "failed", error: CODE, message }
 * CODE is one of BAD_CASE_INPUT, TIMEOUT, EXTRACTION_FAILED, MODEL_UNAVAILABLE, INTERNAL_ERROR.
 */
export const CASE_DEADLINE_MS = 170_000; // plan §8 #24
const KNOWN_CODES = ["EXTRACTION_FAILED", "MODEL_UNAVAILABLE"];

type Run = typeof runPipeline;

export async function runEvaluation(cases: any[], run: Run = runPipeline, deadlineMs = CASE_DEADLINE_MS) {
  const allowPrivateHosts = process.env.ALLOW_PRIVATE_HOSTS === "true";

  // Plan §8 #23: a repeated id is suffixed, not dropped.
  const seen = new Map<string, number>();
  const ids = cases.map((c, i) => {
    const id = String(c?.id ?? `case-${i + 1}`);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    if (n === 1) return id;
    console.error(`warning: duplicate case id "${id}", renamed to "${id}-${n}"`);
    return `${id}-${n}`;
  });

  async function one(c: any, id: string) {
    const started = Date.now();
    try {
      if (typeof c?.jd !== "string" || !c.jd.trim()) throw new Error("jd must be a non-empty string");
      normalizeInput({ jd: c.jd, company_url: c.url, days: c.days });
    } catch (e: any) {
      return { id, status: "failed", error: "BAD_CASE_INPUT", message: e.message };
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      // ponytail: the timed-out pipeline keeps running in the background and still uses the
      // shared LLM queue; thread an AbortSignal through runPipeline if that starves later cases.
      const kit = await Promise.race([
        run({ jd: c.jd, company_url: c.url, days: c.days }, { dedupe: false, allowPrivateHosts }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("TIMEOUT")), deadlineMs);
        }),
      ]);
      return { id, status: "ok", kit: toAppendixA(kit as any) };
    } catch (e: any) {
      const code = e.message === "TIMEOUT" || KNOWN_CODES.includes(e.message) ? e.message : "INTERNAL_ERROR";
      return { id, status: "failed", error: code, message: e.message };
    } finally {
      clearTimeout(timer);
      console.error(`[${id}] done in ${Math.round((Date.now() - started) / 1000)}s`);
    }
  }

  // Concurrency 2 over the shared LLM queue (plan §4).
  const results: any[] = [];
  for (let i = 0; i < cases.length; i += 2) {
    results.push(...(await Promise.all(cases.slice(i, i + 2).map((c, j) => one(c, ids[i + j]!)))));
  }
  return results;
}

async function main() {
  const [casesPath, outPath = "evaluation-results.json"] = process.argv.slice(2);
  if (!casesPath) {
    console.error("Usage: npm run evaluate -- <cases-file.json> [output.json]");
    process.exit(1);
  }

  const cases = JSON.parse(await readFile(casesPath, "utf-8"));
  if (!Array.isArray(cases)) {
    console.error("The cases file must hold a JSON array.");
    process.exit(1);
  }
  console.error(`Evaluating ${cases.length} cases...`);
  const results = await runEvaluation(cases);
  await writeFile(outPath, JSON.stringify(results, null, 2) + "\n");

  for (const r of results) {
    console.error(r.status === "ok" ? `[${r.id}] ok: ${r.kit.questions.length} questions` : `[${r.id}] failed: ${r.error}`);
  }
  console.error(`Wrote ${outPath}`);
  // A timed-out pipeline may still be running; it must not hold the process open.
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
