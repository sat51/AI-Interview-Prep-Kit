import { z } from "zod";
import { complete } from "../llm/client.ts";
import { type Page } from "../retrieval/fetchPage.ts";
import { type Snippet } from "../retrieval/search.ts";

export type CompanyBrief = {
  summary: string;
  url_unreachable: boolean;
  no_hiring_page: boolean;
  no_discussion: boolean;
};

const briefSchema = z.object({
  summary: z.string(),
});

export async function summariseCompany(
  about: Page | null,
  hiring: Page | null,
  discussions: Snippet[],
): Promise<CompanyBrief> {
  const url_unreachable = !about && !hiring;
  const no_hiring_page = !hiring;
  const no_discussion = discussions.length === 0;

  if (url_unreachable || no_hiring_page || no_discussion) {
    // Generate brief from titles/headers in code to stay fast and robust
    const summary = [
      url_unreachable ? "Site unreachable." : "",
      no_hiring_page ? "No public hiring process found." : "",
      no_discussion ? "No public discussion found." : "",
    ].filter(Boolean).join(" ");

    return { summary, url_unreachable, no_hiring_page, no_discussion };
  }

  const system = "Summarize the company's mission and culture based on the provided data.";
  const user = `About: ${about?.text}\nHiring: ${hiring?.text}\nDiscussion: ${discussions.map(d => d.content).join("\n")}`;

  const result = await complete({
    system,
    user,
    schema: briefSchema,
    stage: "summariseCompany",
  });

  return {
    summary: result.summary,
    url_unreachable,
    no_hiring_page,
    no_discussion
  };
}
