import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Read per call, so tests can point it at a temp directory.
const cacheDir = () => process.env.LLM_CACHE_DIR || ".llm-cache";

export async function getCachedResponse(
  model: string,
  system: string,
  user: string,
): Promise<string | null> {
  try {
    const key = hash(model, system, user);
    return await readFile(join(cacheDir(), key), "utf-8");
  } catch {
    return null;
  }
}

export async function setCachedResponse(
  model: string,
  system: string,
  user: string,
  response: string,
): Promise<void> {
  try {
    await mkdir(cacheDir(), { recursive: true });
    const key = hash(model, system, user);
    await writeFile(join(cacheDir(), key), response, "utf-8");
  } catch (e) {
    // Cache failures are non-fatal
    console.error("Cache write failed", e);
  }
}

function hash(model: string, system: string, user: string): string {
  return createHash("sha256")
    .update(model + system + user)
    .digest("hex");
}
