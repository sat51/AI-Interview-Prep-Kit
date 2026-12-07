/**
 * Stage 11. Generates flashcards for rapid-fire recall based on requirements and questions.
 * If the model fails, degrades gracefully by deriving flashcards in code from question prompts.
 */
import { z } from "zod";
import { complete } from "../llm/client.ts";
import { type Flashcard, type Question, type Requirement } from "../contract.ts";

const flashcardsOutputSchema = z.object({
  flashcards: z.array(
    z.object({
      front: z.string().min(1),
      back: z.string().min(1),
      requirement_ids: z.array(z.string()).default([]),
    }),
  ),
});

export type FlashcardKit = {
  flashcards: Flashcard[];
  id_seq: number;
};

export async function generateFlashcards(
  requirements: Requirement[],
  questions: Question[],
  id_seq: number,
  mockResponse?: any,
): Promise<FlashcardKit> {
  let currentIdSeq = id_seq;
  const knownReqIds = new Set(requirements.map((r) => r.id));

  // Fallback in code: derive directly from questions
  function fallbackFromQuestions(): Flashcard[] {
    return questions.slice(0, 10).map((q) => {
      const validReqs = q.requirement_ids.filter((id) => knownReqIds.has(id));
      return {
        id: `f${currentIdSeq++}`,
        front: `Key concept: ${q.prompt.slice(0, 80).trim()}...`,
        back: q.rationale || "Review foundational concepts and trade-offs.",
        requirement_ids: validReqs,
        origin: "fallback",
        edited: false,
        pinned: false,
        gen: {
          pass: 1,
          batch: "fallback:questions",
          at: new Date().toISOString(),
        },
      };
    });
  }

  const system = `You are an expert technical interviewer. Generate concise study flashcards for quick recall.
Front: A direct question or prompt testing a core concept.
Back: A concise, accurate explanation or answer (1-3 sentences).
Assign relevant requirement_ids from the given list.`;

  const user = `Requirements:\n${JSON.stringify(requirements.map((r) => ({ id: r.id, text: r.text, kind: r.kind })))}

Key Questions to focus on:\n${JSON.stringify(questions.map((q) => ({ id: q.id, prompt: q.prompt, requirement_ids: q.requirement_ids })))}`;

  try {
    const res = await complete(
      {
        system,
        user,
        schema: flashcardsOutputSchema,
        stage: "generateFlashcards",
      },
      mockResponse,
    );

    const flashcards: Flashcard[] = res.flashcards.map((f) => ({
      id: `f${currentIdSeq++}`,
      front: f.front,
      back: f.back,
      requirement_ids: f.requirement_ids.filter((id) => knownReqIds.has(id)),
      origin: "generated",
      edited: false,
      pinned: false,
      gen: {
        pass: 1,
        batch: "flashcards",
        at: new Date().toISOString(),
      },
    }));

    // If model returned 0 flashcards but we have questions, use fallback
    if (flashcards.length === 0 && questions.length > 0) {
      return { flashcards: fallbackFromQuestions(), id_seq: currentIdSeq };
    }

    return { flashcards, id_seq: currentIdSeq };
  } catch {
    // Stage degradation: build honest flashcards in code from question prompts
    return { flashcards: fallbackFromQuestions(), id_seq: currentIdSeq };
  }
}
