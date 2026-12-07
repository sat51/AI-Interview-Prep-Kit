import { readFile } from "node:fs/promises";
import { runPipeline } from "../pipeline/runPipeline.ts";
import { toAppendixA } from "../contract.ts";

async function main() {
  const [jdPath, url, days] = process.argv.slice(2);
  if (!jdPath || !url || !days) {
    console.error("Usage: npm run generate -- <jd-file> <url> <days>");
    process.exit(1);
  }

  try {
    const jd = await readFile(jdPath, "utf-8");
    console.log(`Generating kit for ${url} over ${days} days...`);

    const kit = await runPipeline({ jd, company_url: url, days });
    const output = toAppendixA(kit as any);

    console.log("\n--- Generation Complete ---\n");
    console.log(`Title: ${output.role.title}`);
    console.log(`Questions: ${output.questions.length}`);
    console.log(`Flashcards: ${output.flashcards.length}`);
    console.log(`Schedule Days: ${output.schedule.days.length}`);
    console.log("\nFirst day focus:", output.schedule.days[0]?.focus);

    // Check for fallbacks/uncovered
    const fallbacks = output.questions.filter(q => q.origin === "fallback");
    if (fallbacks.length > 0) {
      console.log(`\nWarnings: ${fallbacks.length} fallback questions generated.`);
    }

  } catch (e) {
    console.error("Generation failed:", e);
    process.exit(1);
  }
}

main();
