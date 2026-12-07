/**
 * Stage 8. Plans question batches deterministically in code.
 *
 * Rules from plan §2:
 * - kind: technical -> technical batch
 * - seniority is senior/staff OR requirement text mentions scale/architecture/distributed/latency/throughput -> system-design batch
 * - kind: behavioural -> behavioural batch
 * - kind: domain -> company-fit batch
 * - Always at least one company-fit batch (for at least 2 company-fit questions)
 * - If shape has named interview stages, adds one batch per named round
 * - At most 4 requirements per batch
 * - Each batch carries a label like "technical:r1,r2"
 */
import type { CATEGORIES, Requirement } from "../contract.ts";
import type { InterviewShape } from "./deriveInterviewShape.ts";

export type Category = (typeof CATEGORIES)[number];

export type QuestionBatch = {
  category: Category;
  requirement_ids: string[];
  batch: string;
  round: string | null;
  targetCount: number;
};

const SCALE_REGEX = /\b(scale|architecture|distributed|latency|throughput)\b/i;

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function planQuestionBatches(
  requirements: Requirement[],
  seniority: "junior" | "mid" | "senior" | "staff" | "unknown",
  shape: InterviewShape = null,
): QuestionBatch[] {
  const batches: QuestionBatch[] = [];

  const technicalReqs = requirements.filter((r) => r.kind === "technical");
  const behaviouralReqs = requirements.filter((r) => r.kind === "behavioural");
  const domainReqs = requirements.filter((r) => r.kind === "domain");

  // 1. Technical batches (max 4 requirements per batch)
  for (const group of chunk(technicalReqs, 4)) {
    const ids = group.map((r) => r.id);
    batches.push({
      category: "technical",
      requirement_ids: ids,
      batch: `technical:${ids.join(",")}`,
      round: null,
      targetCount: Math.max(2, ids.length),
    });
  }

  // 2. System design trigger: senior/staff or mentions scale/architecture/distributed/latency/throughput
  const isSenior = seniority === "senior" || seniority === "staff";
  const scaleReqs = technicalReqs.filter((r) => SCALE_REGEX.test(r.text));

  if (isSenior || scaleReqs.length > 0) {
    const sysDesignReqs = scaleReqs.length > 0 ? scaleReqs : technicalReqs;
    const group = sysDesignReqs.slice(0, 4);
    const ids = group.map((r) => r.id);
    batches.push({
      category: "system-design",
      requirement_ids: ids,
      batch: `system-design:${ids.join(",") || "general"}`,
      round: null,
      targetCount: 2,
    });
  }

  // 3. Behavioural batches
  for (const group of chunk(behaviouralReqs, 4)) {
    const ids = group.map((r) => r.id);
    batches.push({
      category: "behavioural",
      requirement_ids: ids,
      batch: `behavioural:${ids.join(",")}`,
      round: null,
      targetCount: Math.max(2, ids.length),
    });
  }

  // 4. Domain batches
  for (const group of chunk(domainReqs, 4)) {
    const ids = group.map((r) => r.id);
    batches.push({
      category: "company-fit",
      requirement_ids: ids,
      batch: `company-fit:${ids.join(",")}`,
      round: null,
      targetCount: Math.max(2, ids.length),
    });
  }

  // 5. Always ensure at least 2 company-fit questions
  const hasCompanyFit = batches.some((b) => b.category === "company-fit");
  if (!hasCompanyFit) {
    batches.push({
      category: "company-fit",
      requirement_ids: [],
      batch: "company-fit:general",
      round: null,
      targetCount: 2,
    });
  }

  // 6. One batch per named interview round if shape exists
  if (shape && shape.stages && shape.stages.length > 0) {
    for (const stageName of shape.stages) {
      const lower = stageName.toLowerCase();
      let category: Category = "technical";
      if (lower.includes("design") || lower.includes("architecture")) {
        category = "system-design";
      } else if (lower.includes("behavior") || lower.includes("culture") || lower.includes("fit")) {
        category = "behavioural";
      }

      batches.push({
        category,
        requirement_ids: [],
        batch: `round:${stageName.toLowerCase().replace(/\s+/g, "-")}`,
        round: stageName,
        targetCount: 2,
      });
    }
  }

  return batches;
}
