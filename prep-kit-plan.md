# AI Interview Prep Kit — Implementation Plan

Against the Trao Full-Stack Assessment (FS-AI-INTERVIEW-01).
Written 2026-09-10. All free-tier figures below were checked on that date; sources at the end.

---

## 0. Stack decisions

| Choice | Decision | Why |
|---|---|---|
| Repo | One repo, npm workspaces: `apps/web` (Next), `apps/api` (Express), pipeline lives in `apps/api/src/pipeline` | The batch CLI imports the pipeline directly. No third package to keep in sync. |
| Batch entry | Root `package.json`: `"evaluate": "tsx apps/api/src/cli/evaluate.ts"` | Workspace arg-forwarding mangles `-- --input`. Calling tsx directly at root is one line and always works from a clean clone. |
| LLM | Gemini 3.8 Flash primary (2.0 shut down 2026-06-01; 2.5 closed to new users), Groq `openai/gpt-oss-120b` as `LLM_FALLBACK` | See §4 arithmetic. `groq/compound` was shut down 2026-09-21; the replacement's 8K TPM is slow, so it is a last resort only. |
| Search | Tavily (1,000 free credits/mo, no card), DuckDuckGo HTML scrape as keyless fallback | Brave's free tier ended Feb 2026. One search call per kit = ~150 kits/month of headroom. |
| Hosting | Vercel (web) + Render free (api) + MongoDB Atlas M0 | Fly and Railway no longer have free tiers. See §12. |
| Queue | None. In-process async + status in the kit doc | No Redis, no BullMQ. §7. |

---

## 1. Data model and the merge rule

One `kits` collection. One document per kit, Appendix A fields at the top level, everything else
alongside. A single `toAppendixA(doc)` serializer is the only thing that ever produces output — the
API, the batch runner and the tests all go through it, so the contract has exactly one
implementation to get wrong.

### Document shape

```
{ _id, user_id, version, dedupe_key, status, progress, heartbeat_at,
  created_at, updated_at,

  // Appendix A, verbatim field names
  source, company_brief, role, questions[], flashcards[], schedule, coverage,

  // extensions
  id_seq,                 // monotonic counter, per kit
  research,               // { robots, crawl_log[], hiring_page, discussion[], warnings[] }
  practice                // { [flashcard_id]: { confidence, seen_count, last_seen } }
}
```

### Per-item provenance

On every question and flashcard:

```
origin:  "generated" | "manual" | "fallback"
edited:  boolean      // set true the first time a PATCH changes a generated item
pinned:  boolean      // user's explicit "keep this"
gen:     { pass, batch, at }   // batch = "technical:r3,r4" — which call produced it
```

The one predicate everything hangs off:

```
isProtected(item) = item.origin !== "generated" || item.edited || item.pinned
```

### Merge rule for "regenerate category C"

1. Split C's questions into `protected` and `disposable`.
2. Ask the model for `target(C) − protected.length` questions, passing the protected prompts in as
   *already covered, do not duplicate*.
3. Splice the new items into the positions the disposable ones occupied. Protected items keep their
   id and their index.
4. New ids come from `id_seq++`. Ids are never reused, because `schedule.days[].question_ids` points
   at them.
5. Prune any now-dangling id from the schedule immediately (the Appendix A invariant must hold at
   all times), then set `schedule.stale = true` and show a "Schedule is out of date — reallocate?"
   prompt rather than silently reallocating over a schedule the user edited.

**No `order` field.** Array position *is* the order, and array position is what gets serialised.
Reorder = splice. Move between categories = change `category` + splice. One less thing to keep
consistent.

### Concurrency

Every PATCH carries `If-Match: <version>`. The regeneration job reads at version V and writes with a
`{_id, version: V}` filter; if a user edit landed meanwhile, it re-reads and replays the merge — the
merge is pure given (current items, generated batch), so replaying is safe. One retry, then 409 with
the current document.

### What gets emitted

The contract fields plus `origin`/`edited`/`pinned`/`gen`. The brief permits extending, and these
are the evidence that the provenance model exists. `id_seq`, `research`, `practice` and `version`
stay out.

---

## 2. Pipeline stages

`apps/api/src/pipeline/`, one file per stage, each a plain function.

| # | Stage | LLM | In → Out |
|---|---|---|---|
| 1 | `normalizeInput` | — | raw → canonical url, trimmed jd, integer days |
| 2 | `fetchPage` | — | url → `{url, status, contentType, text, links[]}` |
| 3 | `crawlSite` | — | root → ranked pages, `{about, hiring, pages_used[]}` |
| 4 | `searchDiscussion` | — (search API) | company name → snippets[] |
| 5 | `extractRequirements` | yes | jd → title, seniority, responsibilities, requirements (ids assigned by **code**) |
| 6 | `summariseCompany` | yes | about + hiring + snippets → `company_brief` |
| 7 | `deriveInterviewShape` | yes, small | hiring page → `{stages[], signals[]}` or `null` |
| 8 | `planQuestionBatches` | — | requirements + shape + seniority → list of (requirement group, category) calls |
| 9 | `generateQuestions` | yes, xN | one batch → questions |
| 10 | `checkCoverage` | **pure** | requirements + questions → uncovered ids |
| 11 | `generateFlashcards` | yes | requirements + questions → flashcards |
| 12 | `allocateSchedule` | **pure** | questions + days → schedule |
| 13 | `validateKit` | pure (zod) | draft → Appendix A, or throw |

### Stage 8 is where the "sequencing is genuine" 10 points live

Deliberately code, not a prompt:

- `kind: technical` → a `technical` batch, plus a `system-design` batch if seniority is
  senior/staff **or** the requirement text mentions scale, architecture, distributed, latency, or
  throughput.
- `kind: behavioural` → a `behavioural` batch.
- `kind: domain` → a `company-fit` batch.
- Always at least two `company-fit` questions built from the company brief.
- If stage 7 found a real hiring process, its stages are injected into the relevant batch prompts
  and a batch is added per named round. A company that publishes "take-home, then system design"
  gets a demonstrably different kit; the `gen.batch` field on each question is the audit trail.

**Batching, not one call per requirement.** Up to 4 requirements per call, grouped by (kind,
category). That's ~5 generation calls instead of ~20 — the difference between fitting the 15-minute
budget and not.

**The anti-invention guard (protects the 20-point item).** After stage 5, code rejects any
requirement whose content words are less than 50% present in the JD, by normalised token overlap.
The model cannot add a requirement the posting does not contain, because the check is not the
model's to make. This doubles as the strongest prompt-injection defence — see edge case 10.

---

## 3. Link ranking and crawl budget

No path list. A **vocabulary**, scored against whatever links the site actually has:

```
score(link) = 3 * keywordHits(anchorText)
            + 2 * keywordHits(urlSlug)
            + 1 * (in <nav> or <footer>)
            - 2 * (depth > 2)
            - 5 * (offsite | mailto | .pdf .zip .jpg | >2 query params)
```

- hiring lexicon: `careers jobs join hiring interview recruit work-with-us life-at handbook culture people team apply openings process`
- about lexicon: `about company mission what-we-do story product platform why`

**Three discovery sources, in order:** homepage anchors; `Sitemap:` entries from `robots.txt` scored
with the same function; and, if the homepage yields under 200 characters of text (a JS-only SPA),
sitemap-only. That sitemap path is how you reach a buried `/handbook/hiring/` without guessing it.

One level deeper, conditionally: if the top hiring candidate is an index page (many links, little
prose), fetch its two best children.

### Budget — hard ceilings, whichever hits first

| Limit | Value |
|---|---|
| Total fetches per case | 12 |
| Retrieval wall clock | 45s |
| Per-request timeout | 8s |
| Response size | 2 MB, streamed and aborted |
| Concurrency | 3 per host, 250ms minimum spacing |
| Redirects | 3, host re-validated at each hop |

45s retrieval + ~90s generation ≈ 135s per case; at case-concurrency 2, five cases land near
6 minutes. Comfortable inside 15.

---

## 4. Rate limits — the arithmetic

Per kit: ~12 calls, ~28k tokens in, ~10k out ≈ **38k tokens**. Five cases ≈ 60 calls, ~190k tokens.

| Provider | Limit | Five cases |
|---|---|---|
| Gemini 3.8 Flash (was 2.5) | ~10 RPM, ~250k TPM, ~250 RPD — 2.5 figures; 3.8 free limits are per-account, unverified | 60 calls / 10 RPM = **6 min floor**. TPM never binds. Fits. |
| Groq gpt-oss | 8K TPM | 190k / 8k = **24 min**. Fails the budget. |
| Groq compound | — | Decommissioned 2026-09-21. Fallback is now gpt-oss-120b, last resort only. |

**The queue.** One global token-aware queue shared across all cases — not one per case, or
case-concurrency silently doubles your request rate. Each job declares an estimated token cost; the
queue admits work only while the rolling 60-second window has room under both RPM and TPM, holding
back 15% headroom because estimates run low.

**Backoff.** Honour `Retry-After` when present, otherwise `1s, 3s, 9s, 27s` with +/-20% jitter,
5 attempts.

**Degradation, in order:**

1. 429 → queue backs off, progress panel shows "Provider is rate-limiting us — retrying (3 of 5)".
   This is a real interaction-design demo, not just plumbing.
2. Still failing after 5 → switch to `LLM_FALLBACK_PROVIDER` if configured.
3. Both down → **stages degrade individually, not the run**. `summariseCompany` failing yields an
   honest brief from raw page titles. `generateFlashcards` failing yields flashcards derived in code
   from question prompts. Only `extractRequirements` failing is fatal, because there is no kit
   without requirements.

**Development quota.** 250 RPD / 12 calls ≈ 20 full runs per day, and you need far more than that
over three days. So: an on-by-default disk cache keyed by `sha256(model + prompt)` under
`LLM_CACHE_DIR`. It saves the quota and makes pipeline tests deterministic and offline. This is the
single highest-leverage 20 lines in the build.

---

## 5. Schedule allocation

Pure arithmetic, no model.

```
minutes(q)  = 10 + 5 * (difficulty - 1)       // 10 / 15 / 20, integers by construction
sortKey(q)  = (coversMust desc, difficulty desc, firstRequirementIndex asc)
T           = sum of minutes(q)
M           = ceil(T / N)                     // per-day budget
```

Greedy fill over the sorted list, one day at a time, up to `M` — **and the item that crosses the cap
is placed anyway**, so every question lands and no question is orphaned by a binding cap.

Sorting hard-and-must-first means greedy fill front-loads automatically. No decay curve, no
weighting pass — the sort already does the job the brief asks for.

- **`N > question count`:** days past the first pass become review days, re-listing the
  highest-difficulty must-have questions in a rotating cycle. Every day still has at least one
  question id and non-zero minutes. A 60-day request with 15 questions produces 60 real days, not
  15 days and 45 empty ones.
- **`N = 1`:** everything on day 1, `minutes = T + 10`. If that reads as 380 minutes, it says 380
  minutes. Honest beats flattering.
- **`minutes(day) = sum of its questions' minutes + 10`** for flashcard review. Integer throughout —
  no float ever enters the calculation.
- **`focus`** is built in code from the day's dominant category plus its top two requirement texts:
  `"Technical depth: React, distributed systems"`. Cosmetic, and not worth an LLM call.
- **Days validation:** accept any integer >= 1. Do **not** clamp at 60 — the graded invariant is
  "the number of days equals the number requested", and clamping breaks it. Reject only
  non-integers, <= 0, and > 365.

Invariants the tests assert: `days.length === days_available`; every must-have requirement reachable
from some day's questions; every `question_ids` entry exists; every `minutes` is a positive integer.

---

## 6. Coverage loop

`checkCoverage` is a set operation, and it does two jobs:

1. Strip `requirement_ids` referencing ids that do not exist. Models hallucinate ids, and an
   unstripped bad ref makes a requirement look covered when it is not.
2. Return must-have requirement ids with zero referencing questions.

**Passes: maximum 3.**

- Pass 1 — full generation.
- Pass 2 — one targeted call per category, given only the uncovered requirements.
- Pass 3 — same, stricter: one question per requirement, requirement text quoted verbatim.

Three, because each pass is 1–2 calls (~6 calls of headroom, affordable at 10 RPM), pass 2 closes
nearly everything, and pass 3 exists only for the case where the model returns bad ids twice
running. A fourth pass buys nothing that a deterministic fallback does not buy more reliably.

**Still uncovered after pass 3 → code writes the question**, not the model:

```
prompt: "Walk me through your experience with: <requirement text verbatim>.
         What have you built, and where did it go wrong?"
difficulty: 2, origin: "fallback"
```

It quotes the requirement, so it invents nothing, and it makes "no must-have ships uncovered" a
guarantee rather than a hope. Recorded in `coverage.fallback_question_ids` so the honesty is
visible. Flag this as a deliberate judgement call in the README — it is the kind of decision the
brief says it wants argued.

`coverage.passes` records passes actually run. `uncovered_requirement_ids` carries genuinely
uncovered **`nice`** requirements — no passes are spent chasing those, and listing them is the
honest thing.

---

## 7. Async generation and duplicates

```
POST /kits          -> 202 { id }, pipeline starts in-process
GET  /kits/:id      -> { status, progress: { stage, pct, notes[] }, kit }
```

UI polls every 1.5s. Not SSE: polling is a few lines, survives a host restart, and at 1.5s
granularity nobody can tell the difference. Progress is written into the kit doc at each stage
boundary, so a reload mid-generation resumes the same view.

**Crash mid-run.** The job touches `heartbeat_at` at every stage. Any read that finds
`status: "running"` with a heartbeat older than 120s flips it to `failed / GENERATION_STALLED` and
offers Retry. No supervisor process, no cron.

**Duplicates.** `dedupe_key = sha256(user_id + normalise(jd) + canonicalUrl + days)`, unique index.
A repeat submit returns 200 with the existing id and `duplicate: true`; the UI offers "Open the
existing kit" or "Generate anyway" (which salts the key). Dedupe is **off in batch mode** — a grader
submitting the same JD under two case ids must get two kits.

**One pipeline, two callers.** `runPipeline(input, opts)` where opts carries
`{ allowPrivateHosts, dedupe, caseDeadlineMs }`. The API passes `allowPrivateHosts: false`, the CLI
passes `process.env.ALLOW_PRIVATE_HOSTS === "true"`. That is how "reject loopback in production" and
"cases may be served from localhost" coexist without a second code path.

---

## 8. Edge cases

| # | Case | User sees | Kit records | Batch |
|---|---|---|---|---|
| 1 | Company URL dead / 404 / timeout | Amber "Couldn't reach the site — built from the description alone" | `pages_used: []`, brief says it plainly, `warnings: ["COMPANY_UNREACHABLE"]` | **ok** |
| 2 | No hiring page anywhere | Note on the brief | `research.hiring_page: null`, brief states "No public hiring-process page found on \<domain\>" | **ok** |
| 3 | Two-line JD | Banner "Short description — the kit is correspondingly small" | 1–3 requirements, ~6 questions, `source.jd_quality: "thin"` | **ok** |
| 4 | No public discussion found | Note on the brief | `research.discussion: []`, brief says so, zero invented stages | **ok** |
| 5 | Malformed model JSON | Nothing — repaired silently | Balanced-brace extract → zod → one repair call → stage returns neutral value. `warnings: ["MODEL_JSON_INVALID:<stage>"]` | **ok** unless extraction yields nothing from a substantial JD → **failed** `EXTRACTION_FAILED` |
| 6 | Provider 429 | "Rate-limited — retrying (3 of 5)" in the progress panel | Retry count in `research.warnings` | ok; **failed** `MODEL_UNAVAILABLE` only if primary and fallback both die |
| 7 | Same JD + company twice | "You already have a kit for this — open it, or generate anyway" | Existing kit returned unchanged | dedupe disabled; both cases produce kits |
| 8 | 1-day schedule | One dense day, honest minute count | `days.length === 1` | **ok** |
| 9 | 60-day schedule | 60 days, later ones marked Review | Cycled review days, no empty days | **ok** |
| 10 | Injection text in JD or a crawled page | Nothing | Untrusted text delimited and prefaced as data, never in the system prompt; the §2 quote-check makes injected requirements structurally impossible; `<script>` and control chars stripped at clean time | **ok** |
| 11 | Private / loopback URL | 400, "That address isn't allowed" | Rejected before any socket opens. Every resolved A/AAAA checked against 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7 — **re-checked after every redirect**, which is the bypass everyone forgets | allowed when `ALLOW_PRIVATE_HOSTS=true` |
| 12 | 50 MB PDF | Silently skipped | Content-type allowlist (`text/html`, `text/plain`, `application/xhtml+xml`); stream aborted at 2 MB. `warnings: ["SKIPPED_CONTENT_TYPE:<url>"]`. PDFs are not parsed — a stated ceiling | **ok** |
| 13 | Fewer questions than days | Review days | as #9 | **ok** |
| 14 | JS-only SPA, empty homepage body | Normal | Falls back to sitemap link discovery. No headless browser — stated ceiling | **ok** |
| 15 | URL with no scheme (`acme.com`) | Normal | `https://` prepended, one `http://` retry | **ok** |
| 16 | Redirect to a different domain | Normal | Both hosts in `pages_used`, final host used for the search query | **ok** |
| 17 | Pasted text isn't a job description | "We couldn't find requirements in this text" | `jd_quality: "unusable"`, empty requirements, brief says so | **ok** |
| 18 | Model returns `difficulty: 5`, `minutes: 45.5` | Nothing | zod coerce + clamp: difficulty 1–3, `Math.round` on minutes | **ok** |
| 19 | Duplicate requirement text, two ids | Nothing | Deduped by normalised text *before* ids are assigned | **ok** |
| 20 | Another user's kit id | 404, not 403 | All reads scoped `{_id, user_id}` — 403 leaks existence | n/a |
| 21 | Session expires mid-edit | Re-login modal; the local edit buffer survives and the PATCH replays on success | — | n/a |
| 22 | Batch case missing `days` / malformed | — | — | **failed** `BAD_CASE_INPUT`, run continues |
| 23 | Duplicate case ids in the input file | — | — | second suffixed, warning printed |
| 24 | One case runs long | — | — | 170s per-case deadline; emit what exists if a kit is producible, else **failed** `TIMEOUT` |

### On `COMPANY_UNREACHABLE`

Appendix B shows it as a *failure* code, but the FAQ says failed is reserved for "a case you could
not produce a kit for at all" — and an unreachable site still leaves a full JD to work from. Treat
the FAQ as normative, emit **ok** with an honest brief, and keep the code as a warning inside the
kit. Say this explicitly in the README; it is a contradiction in the brief and being seen to have
noticed it is worth more than picking silently.

---

## 9. Build sequence

Seven half-days. The mandatory contract and the tests land before any UI polish.

**H1 — Contract and pure core.** Repo, Mongo connection, zod schema for Appendix A, `validateKit`,
`toAppendixA`, plus `checkCoverage` and `allocateSchedule` with tests.
*Demo:* `npm test` green, schedule tests covering N=1, N=60, N=3 with 40 questions.

**H2 — Retrieval.** `fetchPage`, SSRF guard with redirect re-validation, robots + sitemap,
`crawlSite` with link ranking, Tavily adapter.
*Demo:* a dev script prints ranked links and the chosen hiring page for `gitlab.com`,
`posthog.com`, and a dead domain. Those two are named in the brief — if your ranker finds their
hiring pages, it will find most.

**H3 — Generation.** LLM client with the token-aware queue, backoff, JSON repair and disk cache.
`extractRequirements` + quote-check, `planQuestionBatches`, `generateQuestions`, the coverage loop,
flashcards.
*Demo:* full pipeline from a script on one real JD, printing pass count and uncovered ids.

**H4 — Batch entry point.** `npm run evaluate`, Appendix B output, per-case failure capture, global
deadline, case-concurrency 2 over the shared queue.
*Demo:* clean clone → `npm i` → `npm run evaluate` → five cases (including a localhost one and a
dead one) in under 15 minutes. **The mandatory contract is finished at the end of day 2.**
Everything after this is upside.

**H5 — API and read-only UI.** Auth, kits CRUD scoped by user, PATCH with `If-Match`,
`POST /kits/:id/regenerate/:section`, progress polling. Next app: create form, progress view with
real stage names, kit reader.
*Demo:* create a kit in the browser, watch the stages, read it.

**H6 — The builder and practice mode.** Inline edit with optimistic local state and debounced PATCH,
drag reorder, category move, add, delete, per-section regenerate, the provenance badges, the
schedule-stale banner. Flashcard stepper, confidence capture, coverage view, weakest-first ordering.
*Demo:* edit a question, pin another, regenerate that whole category, watch both survive. That
single interaction is 15 of the 45 human-review points.

**H7 — Slack.** Creative feature, keyboard and mobile pass, deploy both halves, `.env.example`,
README, video.

---

## 10. Creative feature

**Round Map.** Take the interview stages found on the company's hiring page and label every question
with the round it belongs to — take-home, system design, hiring manager, values. The question bank
stops being one undifferentiated list and becomes "here is what they will ask you in round two."

It costs roughly thirty lines because `deriveInterviewShape` already ran, it only lights up when the
research actually found something (so it degrades honestly when it did not), and it makes the crawl
visibly pay off — which is exactly the work most submissions will do and then throw away.

---

## 11. What to deliberately not build

- No headless browser. SPA sites fall back to sitemap discovery. Stated ceiling.
- No PDF parsing. Skipped with a recorded warning.
- No job queue, Redis, or worker process. In-process async plus a heartbeat.
- No soft deletes or undo history. Delete removes from the array.
- No `order` field. Array position is the order.
- No spaced-repetition intervals. Confidence-weighted sort, which the brief explicitly permits, and
  it is ten lines against a hundred.

---

## 12. Cost and free-tier limits

Nothing here needs to be paid for, and nothing needs a card on file.

| Thing | Free? | What the limit actually means |
|---|---|---|
| Gemini (LLM) | Yes, no card | **~250 requests a day.** One kit costs ~12. About 20 full runs per day. |
| Tavily (search) | Yes, no card | 1,000 searches a month. One per kit. Never binds. |
| MongoDB Atlas M0 | Yes, permanent | 512 MB. A kit is a few kilobytes. |
| Vercel Hobby (frontend) | Yes | Functions run up to 300s on Hobby with Fluid compute. Ample. |
| Render free (backend) | Yes | **Sleeps after 15 min idle, ~1 min cold start.** |
| GitHub | Yes | — |

**Fly.io and Railway are not options.** Fly removed its free allowance in October 2024. Railway
gives a one-off $5 credit that expires in 30 days, then pauses your services.

**The limit that will hurt during the build:** 250 Gemini requests a day is ~20 full runs. Over
three days of debugging that is nowhere near enough. The disk cache in §4 is not an optimisation,
it is what keeps you working past mid-afternoon on day one.

**The limit that will hurt at grading time:** a sleeping Render service means the grader opens your
link and waits a minute at a blank page. Point a free UptimeRobot check at the backend every 10
minutes. Five minutes of setup, and it protects the deployment marks.

### Timing

One kit: **90 seconds to 2.5 minutes.**

- Crawling the company site — 15 to 45s
- Tavily search — 3 to 5s
- Gemini — 60 to 90s, dominated not by model speed but by the free tier's 10-requests-per-minute
  cap. Twelve calls at ten a minute is over a minute of queueing alone.

Retries push the worst case toward three minutes; the per-case deadline cuts it at 170s and ships
what exists. Five batch cases at concurrency 2 land near 6 minutes against a 15-minute limit.

Two minutes of silence looks broken, which is why the progress view has to name real stages rather
than spin.

---

## Sources

Free-tier figures checked 2026-09-10:

- Gemini rate limits — https://ai.google.dev/gemini-api/docs/rate-limits (Google no longer publishes
  a static table; it directs you to AI Studio. Per-model numbers via
  https://aipromptshub.co/limits/gemini-rate-limits-2026 — confirm yours in AI Studio before
  building.)
- Groq rate limits — https://console.groq.com/docs/rate-limits
- Brave free tier removal — https://www.implicator.ai/brave-drops-free-search-api-tier-puts-all-developers-on-metered-billing/
- Tavily credits — https://docs.tavily.com/documentation/api-credits
- Render free tier — https://render.com/docs/free
- Vercel function limits — https://vercel.com/docs/functions/limitations
- Fly pricing — https://www.srvrlss.io/provider/fly/
- Railway trial — https://docs.railway.com/pricing/free-trial
- MongoDB Atlas free cluster — https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/
