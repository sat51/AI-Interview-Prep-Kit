# AI Interview Prep Kit

Turns a job description plus a company URL into a study kit: requirements, questions, flashcards
and a day-by-day schedule. Implementation follows `prep-kit-plan.md`.

## Run

```
npm install
npm test        # node:test, no framework
npm run typecheck
npm run crawl   # H2 demo: gitlab.com, posthog.com, and a dead domain
```

Node 22.18+ is required — TypeScript runs directly via Node's native type stripping, so there is
no build step and no `tsx`.

## Environment

| Variable | Needed for | Default |
|---|---|---|
| `TAVILY_API_KEY` | Search. Free, no card, 1,000 credits a month, one per kit. | unset — falls back to a keyless DuckDuckGo scrape |
| `ALLOW_PRIVATE_HOSTS` | Batch cases served from localhost. Never set in production. | `false` |
| `RUN_SEARCH` | Makes `npm run crawl` also run the discussion search. | `false` |
| `GEMINI_API_KEY` | API key for Gemini (`gemini-3.8-flash`, free tier). | unset |
| `LLM_FALLBACK_PROVIDER` | Set to `groq` to fall back to Groq when Gemini fails. | unset — Gemini failure is `MODEL_UNAVAILABLE` |
| `GROQ_API_KEY` | API key for the Groq fallback (`openai/gpt-oss-120b`). | unset |
| `LLM_CACHE_DIR` | Where valid model answers are saved, so a repeated prompt costs no quota. Delete it to force fresh answers. | `.llm-cache/` |

## Layout

```
apps/api/src/contract.ts              Appendix A schema, validateKit, toAppendixA
apps/api/src/pipeline/                every stage, and runPipeline which runs them in order
apps/api/src/retrieval/               fetchPage, crawlSite, rank, search
apps/api/src/llm/                     Gemini client with Groq fallback, answer cache, JSON repair
apps/api/src/cli/evaluate.ts          npm run evaluate (H4 batch entry)
apps/api/src/dev/crawl.ts             H2 demo script
apps/api/src/dev/generate.ts          one kit from one JD (H3 demo)
```

## Status

**Where it stands (2026-12-14):** H1–H4 are built, so the mandatory batch contract exists. Question
prompts now carry requirement ids and company research, and the company brief uses whatever sources
were found. Next is a real run with a Gemini key, then H5, the API and a read-only web page.

Still open before H4 counts as proven:

- No kit has been generated against the real model yet. Every test runs offline.
- The plan's H4 demo has not been run: five cases, including a localhost one and a dead one, in
  under 15 minutes from a clean clone.
- The Appendix A and Appendix B output shapes are provisional until checked against the brief.

**H1 — contract and pure core: done.**

- `contract.ts` — the Appendix A zod schema, its cross-field invariants, and `toAppendixA`, the
  single serializer every emit path goes through.
- `allocateSchedule` — plan §5. Pure integer arithmetic, no model.
- `checkCoverage` — plan §6. Pure set operation.

**H2 — retrieval: done.**

- `fetchPage` — SSRF guard, 8s timeout, 2 MB streamed and aborted, content-type allowlist,
  3 redirects with the host re-validated at every hop.
- `crawlSite` — robots.txt, sitemap discovery, link ranking, and the plan §3 budget (12 fetches,
  45s wall clock, 3 concurrent, 250ms spacing).
- `rank` — the plan §3 scoring function, over a vocabulary rather than a list of guessed paths.
- `search` — Tavily when a key is present, keyless DuckDuckGo otherwise.

**H3 — generation: done.**

- `normalizeInput` — validation and canonicalization of input.
- `llm/client` — Gemini REST API client with queueing, backoff, JSON repair, and a disk cache of
  answers that passed their schema.
- `extractRequirements` — requirement extraction with anti-invention guard.
- `summariseCompany` — summarises whichever of the about page, hiring page and discussion were found,
  and notes what was missing. Nothing found means no model call; a model failure falls back to page
  titles instead of failing the kit.
- `deriveInterviewShape` — extraction of interview stages from hiring process pages.
- `planQuestionBatches` — deterministic batch planning without LLM calls.
- `generateQuestions` — question generation with 3-pass coverage loop and fallback. Prompts list each
  requirement with its id, so the model can tag what a question covers. Company-fit prompts also get
  the company research (brief, about page, hiring page, discussion), or are told there is none.
- `generateFlashcards` — flashcard generation with graceful code fallback from questions.
- `runPipeline` — orchestrator for stages 1-13. Fills `source.company_name` from the site and
  `coverage` from the real passes run.

**H4 — batch CLI: done.**

- `apps/api/src/cli/evaluate.ts` — batch runner, two cases at a time.
- Writes a JSON array to `evaluation-results.json` (or the second argument): `{ id, status: "ok", kit }`
  or `{ id, status: "failed", error, message }`. Progress goes to stderr.
- Failure codes: `BAD_CASE_INPUT`, `TIMEOUT` (170s per case), `EXTRACTION_FAILED`,
  `MODEL_UNAVAILABLE`, `INTERNAL_ERROR`. A repeated case id gets a `-2` suffix.
- Honours `ALLOW_PRIVATE_HOSTS=true` for cases served from localhost.
- Gemini failure falls back to Groq when configured. Retries follow plan §4: five attempts, and
  only 429, 5xx and network errors are retried.
- Not yet run end to end against a real model.

## Generate Kit
```
npm run generate -- <jd-file> <url> <days>
```

## Evaluate Batch
```
npm run evaluate -- <cases-file.json> [output.json]
```

59 tests, all offline: the private-address table, the HTML parser, ranking, robots parsing, the
fetch limits against a local server, the pipeline stages, the batch failure codes, the LLM fallback,
the schema sent to Gemini, the answer cache, the company name, coverage, the question prompts, and one full pipeline run against
a local site and a stubbed model.

Verified live: `gitlab.com` → `about.gitlab.com/jobs/`, `posthog.com` → `posthog.com/careers`,
a nonexistent domain → `COMPANY_UNREACHABLE` with both the https and http attempts logged.

Not yet built: API and UI (H5–H7). Mongo is deliberately absent —
nothing so far needs it, so it lands with the API in H5.

## Decisions and stated ceilings

**The Appendix B output shape is provisional**, for the same reason as Appendix A below. Reconcile
it against the brief; `evaluate.ts` is the only file that produces it.

**The Groq fallback is slow.** The plan named `groq/compound`, which Groq shut down on
2026-09-21 (console.groq.com/docs/deprecations). The replacement, `openai/gpt-oss-120b`, has an 8K
tokens-per-minute free limit, so a fallback kit may hit the 170s case deadline. It still beats failing.

**The model is `gemini-3.8-flash`.** The code had `gemini-2.0-flash`, which Google shut down on
2026-06-01. 2.5 Flash is now limited to existing users, and Google points new projects at 3.8 Flash
(ai.google.dev/gemini-api/docs/deprecations). Its free tier is confirmed on the pricing page; its
exact free requests-per-minute is shown only in each account's AI Studio, so the queue still
assumes the plan's 10.

**The company name comes from the site's title** when a part of the title names the domain
("GitLab: The DevSecOps Platform" gives "GitLab"), else from the domain ("acme.io" gives "Acme").
No URL gives "Unknown company". Country domains like `acme.co.uk` come out wrong ("Co").

**A timed-out case keeps running in the background** and still uses the shared model queue until
the batch exits. Fixing it means passing a cancel signal through the pipeline.

**Appendix A field names are provisional.** The assessment brief was not available when this was
written, so `contract.ts` uses the field names quoted in the plan. Reconcile it against Appendix A
verbatim before submitting; `contract.ts` is the only file that needs changing.

**A day may hold more than its minute budget.** The schedule fills greedily to
`ceil(total / days)`, and the question that crosses the cap is placed anyway. A binding cap that
orphaned questions would be worse than a day that runs slightly long.

**No `order` field.** Array position is the order, and array position is what gets serialised.

**Days are not clamped at 60.** The graded invariant is that the number of days equals the number
requested. Only non-integers, values below 1, and values above 365 are rejected.

**Empty days are allowed only when the kit has no questions at all.** Otherwise every day carries
at least one question id — days past the first pass re-list the highest-difficulty must-have
questions on a rotating cycle rather than sitting empty.

**The SSRF guard has a TOCTOU window.** The host is resolved and checked, then fetched, and fetch
resolves again — DNS rebinding against a 0-TTL record could still get through. Closing it needs a
pinned-IP dispatcher (undici `Agent` with a custom `lookup`). Marked in `fetchPage.ts`; worth doing
only if this ever accepts URLs from untrusted submitters.

**The keyless search fallback is scraping, and it is unreliable.** DuckDuckGo answers a POST from a
bot user-agent with a 202 challenge page and no results, so the fallback issues a GET with a browser
user-agent instead. Even then it rate-limits and result quality varies with capitalisation. Tavily
is the real path; the fallback exists so a clean clone with no keys still produces something.

**No headless browser.** A JS-only homepage falls back to sitemap link discovery. **No PDF
parsing** — a non-HTML content type is skipped and recorded as `SKIPPED_CONTENT_TYPE`.
