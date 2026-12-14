import { z } from "zod";
import { normalizeInput } from "./normalizeInput.ts";
import { type Page } from "../retrieval/fetchPage.ts";
import { crawlSite } from "../retrieval/crawlSite.ts";
import { searchDiscussion, type Snippet } from "../retrieval/search.ts";
import { extractRequirements } from "./extractRequirements.ts";
import { summariseCompany, type CompanyBrief } from "./summariseCompany.ts";
import { deriveInterviewShape } from "./deriveInterviewShape.ts";
import { planQuestionBatches } from "./planQuestionBatches.ts";
import { generateQuestions } from "./generateQuestions.ts";
import { generateFlashcards } from "./generateFlashcards.ts";
import { allocateSchedule } from "./allocateSchedule.ts";
import { checkCoverage } from "./checkCoverage.ts";
import { validateKit, type Kit, type Question, type Requirement } from "../contract.ts";

export type PipelineOptions = {
  allowPrivateHosts?: boolean;
  dedupe?: boolean;
  caseDeadlineMs?: number;
};

/**
 * The company's name, from the site's own title when it names the domain ("GitLab: The DevSecOps
 * Platform" -> "GitLab"), else the domain word capitalised ("acme.io" titled "Welcome!" -> "Acme").
 */
export function companyName(url: string | null, siteTitle?: string | null): string {
  if (!url) return "Unknown company";
  // ponytail: second-to-last label, so "about.gitlab.com" -> "gitlab"; wrong for "acme.co.uk".
  const labels = new URL(url).hostname.split(".");
  const word = labels[Math.max(0, labels.length - 2)]!;
  const squash = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const named = (siteTitle ?? "")
    .split(/\s[|\-–—:·]\s|:\s/)
    .map((t) => t.trim())
    .find((t) => t && squash(t).includes(squash(word)) && t.length <= 40);
  return named ?? word.charAt(0).toUpperCase() + word.slice(1);
}

export async function runPipeline(
  input: { jd: string; company_url?: string | null; days: number | string },
  opts: PipelineOptions = {},
): Promise<Kit> {
  const { jd, company_url, days } = normalizeInput({
    jd: input.jd,
    company_url: input.company_url,
    days: input.days,
  });

  const research: any = { warnings: [] };

  // 1. Requirements Extraction
  const role = await extractRequirements(jd);

  // 2. Retrieval & Research
  let about = null;
  let hiring = null;
  let finalUrl = company_url;
  let siteTitle: string | null = null;
  let snippets: any[] = [];

  if (company_url) {
    try {
      const crawl = await crawlSite(company_url, { allowPrivateHosts: opts.allowPrivateHosts });
      about = crawl.about;
      hiring = crawl.hiring;
      // Plan §8 #16: after a cross-domain redirect, the final host names the company.
      if (crawl.root) {
        finalUrl = crawl.root.url;
        siteTitle = crawl.root.title;
      }
      research.warnings.push(...crawl.warnings);
    } catch (e) {
      research.warnings.push("COMPANY_UNREACHABLE");
    }
    try {
      const name = new URL(company_url).host.replace(/^www\./, "").split(".")[0]!;
      const { snippets: s, warnings: sw } = await searchDiscussion(name);
      snippets = s;
      research.warnings.push(...sw);
    } catch {
      // Ignore URL parsing errors for non-standard hosts
    }
  }

  // 3. Brief & Shape
  const brief = await summariseCompany(about, hiring, snippets);
  const shape = await deriveInterviewShape(hiring);

  // 4. Generation
  const batches = planQuestionBatches(role.requirements, role.seniority, shape);
  const { questions, id_seq, passes } = await generateQuestions(
    role.requirements,
    batches,
    1,
    undefined,
    companyResearch(companyName(finalUrl, siteTitle), brief, about, hiring, snippets),
  );
  const { flashcards } = await generateFlashcards(role.requirements, questions, id_seq);

  // 5. Schedule & Validation
  const schedule = allocateSchedule(questions, role.requirements, days);

  const draft = {
    source: {
      company_url,
      company_name: companyName(finalUrl, siteTitle),
      jd_quality: role.jd_quality,
      days_available: days,
      pages_used: [about?.url, hiring?.url].filter(Boolean),
    },
    company_brief: brief.summary,
    role,
    questions,
    flashcards,
    schedule,
    coverage: buildCoverage(role.requirements, questions, passes),
  };

  return validateKit(draft);
}

/**
 * What the company-fit prompts get to work from: the brief plus the sources behind it.
 * Empty when retrieval found nothing.
 */
export function companyResearch(
  name: string,
  brief: CompanyBrief,
  about: Page | null,
  hiring: Page | null,
  snippets: Snippet[],
): string {
  const found = [
    about?.text && `About page: ${about.text.slice(0, 4000)}`,
    hiring?.text && `Hiring page: ${hiring.text.slice(0, 4000)}`,
    snippets.length > 0 &&
      `Public discussion:\n${snippets.map((s) => `- ${s.title}: ${s.content}`.slice(0, 500)).join("\n")}`,
  ].filter(Boolean);
  return found.length ? [`Company: ${name}`, `Brief: ${brief.summary}`, ...found].join("\n\n") : "";
}

/** Plan §6: what was covered, which nice-to-haves stayed uncovered, and which questions code wrote. */
export function buildCoverage(requirements: Requirement[], questions: Question[], passes: number) {
  const c = checkCoverage(requirements, questions);
  return {
    passes,
    covered_requirement_ids: c.covered_requirement_ids,
    uncovered_requirement_ids: c.uncovered_nice_ids,
    fallback_question_ids: questions.filter((q) => q.origin === "fallback").map((q) => q.id),
  };
}
