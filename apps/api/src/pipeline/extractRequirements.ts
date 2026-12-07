import { z } from "zod";
import { complete } from "../llm/client.ts";
import { type Requirement, KINDS } from "../contract.ts";

export type JDQuality = "ok" | "thin" | "unusable";

export type ExtractionResult = {
  title: string;
  seniority: "junior" | "mid" | "senior" | "staff" | "unknown";
  responsibilities: string[];
  requirements: Requirement[];
  jd_quality: JDQuality;
};

const extractionSchema = z.object({
  title: z.string(),
  seniority: z.enum(["junior", "mid", "senior", "staff", "unknown"]),
  responsibilities: z.array(z.string()),
  requirements: z.array(
    z.object({
      text: z.string(),
      kind: z.enum(KINDS),
      priority: z.enum(["must", "nice"]),
    }),
  ),
});

function getWords(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
}

export async function extractRequirements(jd: string, mockResponse?: any): Promise<ExtractionResult> {
  const system = `Extract job title, seniority, responsibilities, and requirements from the JD.
    Kind must be one of: technical, behavioural, domain.
    Priority must be: must, nice.`;

  const result = await complete({
    system,
    user: `JD Data: \n\n${jd}`,
    schema: extractionSchema,
    stage: "extractRequirements",
  }, mockResponse);

  const jdWords = getWords(jd);
  const requirements: Requirement[] = [];
  const seen = new Set<string>();

  for (const req of result.requirements) {
    const reqWords = getWords(req.text);
    if (reqWords.size === 0) continue;

    const overlap = [...reqWords].filter((w) => jdWords.has(w)).length / reqWords.size;
    if (overlap < 0.5) continue;

    const normalized = req.text.toLowerCase().trim();
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    requirements.push({
      id: `r${requirements.length + 1}`,
      text: req.text,
      kind: req.kind,
      priority: req.priority,
    });
  }

  const jdWordCount = jd.split(/\s+/).length;
  let jd_quality: JDQuality = "ok";
  if (requirements.length === 0) jd_quality = "unusable";
  else if (jdWordCount < 50) jd_quality = "thin";

  if (jd_quality === "unusable" && jdWordCount > 20) {
    throw new Error("EXTRACTION_FAILED");
  }

  return {
    title: result.title,
    seniority: result.seniority,
    responsibilities: result.responsibilities,
    requirements,
    jd_quality,
  };
}
