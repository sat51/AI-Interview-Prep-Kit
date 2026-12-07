/**
 * Stage 1. Normalizes and validates raw user/CLI input:
 * - Trims the job description
 * - Canonicalizes company_url (or null if omitted/empty)
 * - Validates days as an integer 1..365 (does not clamp at 60)
 */
import { canonicalUrl } from "../retrieval/fetchPage.ts";

export type RawInput = {
  jd: string;
  company_url?: string | null;
  days: number | string;
};

export type NormalizedInput = {
  jd: string;
  company_url: string | null;
  days: number;
};

export function normalizeInput(raw: RawInput): NormalizedInput {
  if (!raw || typeof raw !== "object") {
    throw new Error("Input must be an object with jd and days");
  }

  const jd = typeof raw.jd === "string" ? raw.jd.trim() : "";

  const parsedDays = typeof raw.days === "number" ? raw.days : Number(raw.days);
  if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 365) {
    throw new Error(`days must be an integer 1..365, got ${raw.days}`);
  }

  let company_url: string | null = null;
  if (raw.company_url && typeof raw.company_url === "string" && raw.company_url.trim()) {
    company_url = canonicalUrl(raw.company_url);
  }

  return {
    jd,
    company_url,
    days: parsedDays,
  };
}
