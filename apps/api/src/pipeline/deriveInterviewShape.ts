import { z } from "zod";
import { complete } from "../llm/client.ts";
import { type Page } from "../retrieval/fetchPage.ts";

export type InterviewShape = {
  stages: string[];
  signals: string[];
} | null;

const shapeSchema = z.object({
  stages: z.array(z.string()),
  signals: z.array(z.string()),
});

export async function deriveInterviewShape(hiring: Page | null): Promise<InterviewShape> {
  if (!hiring) return null;

  const system = "Extract interview stages and key hiring signals from the hiring page.";
  const user = `Hiring page: ${hiring.text}`;

  try {
    return await complete({
      system,
      user,
      schema: shapeSchema,
      stage: "deriveInterviewShape",
    });
  } catch (e) {
    // If model fails, return a simple shape derived from page title or just null?
    // Plan §4 degradation: "If the model fails, build an honest brief in code from page titles."
    // Let's implement that.
    return {
      stages: [hiring.title],
      signals: ["Derived from page title"],
    };
  }
}
