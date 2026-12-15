# Siftmerit: technical plan and task list

Siftmerit is the hiring product described in the product flow document. This plan records the tools, the structure and the order of work agreed on 2026-11-12. Nothing has been built yet.

Revised on 2026-11-16: the work queue moved to BullMQ on Redis, tests and evals were added for the major items, and the task list was cut from 22 tasks into 53 smaller ones. The reasons are in [decisions.md](decisions.md).

The product flow (what the product does) is in [product-flow.md](product-flow.md), in the same folder. This plan does not repeat it. Step and section numbers below refer to that document.

## 1. Context

Small and mid-size companies receive CVs by email and sort them by hand. Siftmerit takes a job description, finds the matching CVs in the company mailbox, scores each one against the job's requirements, drops the ones that miss a must-have, and shows the rest best first, with a proof line for every tick.

Two goals shape the technical choices:

- **A working pilot product** built from pieces that already exist: the InstantBot base, the Scout matching code, and the mailsift mail server.
- **Learning tool calling, MCP and agent building.** The chat agent is therefore a main part of the product and grows task by task, instead of being added once at the end. Learning Redis and BullMQ was added as a goal on 2026-11-16.

## 2. How we work

- Plain simple words. Honest advice, including when an idea is weak.
- Discuss first. No code changes until the user says to go ahead.
- One task at a time. Each task ends with one result that can be checked. The rules for a task are at the top of section 8.
- Each task follows the workflow in `CLAUDE.md`: prepare, discuss, plan, review, build, explain, validate, wrap up.
- Feature-level decisions are made inside their task, not earlier.
- Tests and evals cover the major items only. Tests: the scorer, masking, the proof-line check and company separation. Evals: the requirements draft, the CV check and fact sheet, the ticks, hidden instructions in a CV, and the top five. Everything else is checked by hand. The type check is the gate on every build task. Tests that come with copied code are kept.
- Database changes are written as SQL files and applied only after an explicit go-ahead for that change.

## 3. Decisions made

| Area | Decision |
|---|---|
| Name | Siftmerit. `siftmerit.com` was unregistered and a web search found no product with this name on 2026-11-12. Trademarks were not checked. |
| Repo | A new GitHub repo created by the user. Separate from InstantBot. |
| Stack | One TypeScript repo: Next.js frontend, Node API, and a separate Node worker. Python is added only if a specific job needs it. |
| Database | A new hosted Supabase project (Postgres plus sign-in). No embeddings and no vector search. |
| Mail | mailsift stays a separate MCP server. Our backend calls it over HTTP. |
| Workflow | Plain code plus the work queue. No chain library (no LangChain, no LangGraph). |
| Queue | BullMQ on Redis. The worker takes work items from it. Postgres keeps everything HR sees. No RabbitMQ. Decided on 2026-11-16; the first plan used a Postgres table polled by the worker. |
| AI library | Vercel AI SDK for model calls, the forced output form, tool calling, streaming and the MCP client. Version 7 since task 13. |
| AI model | OpenAI, `gpt-6-luna` for both AI steps, each with its own model and thinking-level setting. Decided in task 13 on 2026-11-25; the test set decides whether it stays. |
| Agent | A real agent in the chat panel, built with AI SDK tool calling. Its tools are our own workflow actions. It also connects to mailsift as an MCP client for read-only mail questions. |
| Core flow | Steps 1 to 8 stay a fixed workflow. Mail is found and picked by code, never by AI. |
| Screens | Hand-written Tailwind components, as in InstantBot. No component library. |
| Users | Several HR users per company, all with the same access. Accounts are created by us. No public sign-up. |
| Development mailbox | Our own Gmail account, with test applications sent to it. |
| Privacy | All CV text passes through one masking step before any AI call. Code hides email addresses, phone numbers and ID numbers, and fills the contact boxes itself. Links, dates of birth, names and addresses are not hidden (changed in task 28 on 2026-12-11; before, links and dates of birth were named too). |
| Hosting | Local for now. Settings come from one checked env file and nothing depends on local files, so it can move to a cloud service later. |
| Tests | Tests and evals for the major items only (see section 2). |

## 4. How the parts fit together

```
Browser (Next.js screens + chat panel)
        |  signed-in user's token
        v
API (Express) ---- queues work ----> BullMQ queue (Redis)
   |      |                                   |
   |      +-- chat agent (AI SDK tools)       v
   |              |                    Worker (Node)
   |              | read-only          |        |
   v              v                    v        v
Supabase     mailsift (MCP over HTTP) <-+    AI model
(Postgres,        |
 sign-in)         v
               Gmail (read-only)
```

- The browser talks only to the API. It never reads the database directly.
- The API handles short requests and the chat agent. Anything long is queued.
- The worker takes queued work: listing mail, fetching mail, reading CVs, re-ticking, daily checks. It saves its results in Supabase.
- Redis holds the queue. Everything HR sees (status, progress, skip reasons) is in Postgres.
- mailsift is the only part that touches Gmail, and it refuses any token that can do more than read.

## 5. Repo layout

```
siftmerit/
  apps/web/              Next.js screens and chat panel
  services/api/          Express API: routes -> controllers -> services -> repositories
  services/worker/       Takes work items from the queue and runs handlers
  packages/core/         Shared logic: AI wrapper, prompts, masking, proof check,
                         scorer, work queue, mailsift client, secret encryption
  supabase/migrations/   SQL files, forward only
  docs/                  product-flow.md, tech-plan.md, table-map.md, decisions.md,
                         status.md
```

**Naming rule.** "Job" always means a hiring job. Background work is called a "work item" and lives in a BullMQ queue, so the two are never confused. BullMQ's own word for a work item is "job"; our code and screens do not use it that way. Code keeps `tenant` and `tenant_id` for a company, because the copied InstantBot code uses those names. Screens say "company".

## 6. What comes from InstantBot

Source repo: `/home/hammadahmad/Documents/General-Chatbot/InstantBot`. Scout is copied, not shared. While both copies exist, Scout is not improved inside InstantBot.

Copied code counts toward a task's size and is explained as if the user has never seen InstantBot.

**Copy almost as is**

| Piece | Source |
|---|---|
| Sign-in form, sign-out | `apps/web-app/src/components/auth-form.tsx`, `sign-out-button.tsx`. InstantBot's page protection (`apps/web-app/src/proxy.ts`, `apps/web-app/src/lib/supabase/*`) is not copied: the session is kept in the browser and a guard written new protects the pages (decided in task 7) |
| API sign-in check and company lookup | `services/platform-api/src/middleware/auth.middleware.ts`, `services/auth.service.ts`, `repositories/tenant*.repository.ts` |
| Company tables | The tenancy part only of `supabase/migrations/20260611000000_platform_foundation.sql` (`tenants`, `tenant_members`, `set_updated_at()`). Its row policies and `current_tenant_ids()` are not copied: our row rules let nobody but the server in (decided in task 6) |
| Secret encryption | `packages/platform-core/src/channels/credentials-crypto.ts` |
| API skeleton | `services/platform-api/src/app.ts`, `index.ts`, `config/env.ts`, `lib/errors.ts`, `lib/supabase.ts`, `middleware/error.middleware.ts`, `lib/rate-limiter.ts` |
| Retry helper | `packages/platform-core/src/lib/retry.ts` |
| Proof-line check | `packages/platform-core/src/matching/text-normalize.ts` (with its tests) |
| API call helper for the web app | `platformFetch` and `PlatformApiError` only, from `apps/web-app/src/lib/platform-api.ts` |

**Copy and adapt**

| Piece | Source | What changes |
|---|---|---|
| AI call wiring | `services/platform-api/src/lib/llm-provider.ts`, `match-llm.ts`, `services/ingestion-worker/src/lib/extraction-llm.ts` | One shared wrapper. Adds result checking, a pause of all AI calls after "slow down", and a cost log. The limit on calls side by side is the queue's (changed in task 30) |
| Requirements from a job description | `packages/platform-core/src/matching/brief-split.ts` | Three kinds (must-have, preferred, nice to have) and the "silent CV" mark. Scout's "essential" means something else. Field mapping is dropped |
| Fact sheet | `packages/platform-core/src/matching/field-extraction.ts` (prompt, `verifyFieldValues`, list and typed-value checks) | Fixed boxes instead of admin-defined fields. The 12,000 character trimming is not copied, because every CV is read in full. As built in task 29: only the core rule of the instructions (the text is the only source; a box it does not state stays empty) and the tidying of list items were taken; `verifyFieldValues` with its quote for every value was not, because our boxes carry no proof quote. Code looks for the name, the city, the country and the links in the CV's text instead |
| Ticks | `packages/platform-core/src/matching/requirement-check.ts` (prompt reading rules, `verifyRequirementChecks`) | One CV per call, four statuses (met, mentioned only, not met, unclear). The call does not see a requirement's kind |
| Dashboard shell | `apps/web-app/src/components/dashboard-shell.tsx`, `dashboard-nav.tsx` | A top bar, not a sidebar, with our own menu items. Only the "which link is active" check and the two file names are taken; the sidebar frame, the icons and the folding group are not (decided in task 8) |
| Candidate card look | The result card in `apps/web-app/src/components/collection-view.tsx` | Visual pattern only |

**Write new.** The page guard in the web app, the BullMQ queue setup, the daily check, the chat agent, the mailsift client, the "is this a CV" check, the masking step, the scorer, the eval runner, and protection against instructions hidden in CV or email text. None of these exist in InstantBot in a form we can copy.

**Leave behind.** InstantBot's Postgres queue and worker loop (`channel-message-queue.ts`, `worker-loop.ts`), chunks, embeddings, the reranker, both Python services, Scout's search and match service, collections tables, chat, widget, WhatsApp and analytics.

## 7. Rules that apply to every task

If this section differs from `CLAUDE.md`, `CLAUDE.md` wins.

**Company separation**
- Every table carries `tenant_id`. The API takes it from the signed-in user, never from the request.
- Every repository function filters by `tenant_id`. The database row rules are a second lock.

**AI calls**
- All calls go through one wrapper, with the model chosen by config.
- The output form is forced twice: the model is given the form, and code checks the result before saving.
- Every call logs its tokens, cost and purpose.
- Calls side by side are limited by the CV reading queue: 10 emails per worker program and 30 over all of them. When the provider says "slow down", every AI call pauses for as long as it asks, and the work item is put aside without losing a try (both since task 30; before, this line promised a retry inside the wrapper).
- CV and email text is always wrapped as data, with a standing instruction to ignore commands inside it.
- CV text is masked before any call.

**Background work**
- Long work never runs inside an API request or a chat reply. It is queued in BullMQ.
- Every work item has a retry limit. Queuing the same thing twice is refused. Every handler is safe to run twice.
- What HR sees (status, progress, skip reasons) is saved in Postgres, never read from Redis. A work item is queued after its Postgres row is saved, and the row is marked failed if queuing throws.
- Daily checks are repeating work items in BullMQ. No outside scheduler.

**Agent**
- A tool is a thin wrapper around a workflow action that a screen button also calls.
- Free actions run at once. Actions that cost AI money or delete data need HR's confirm click.
- Mail access is read-only and goes through mailsift.

**Logs**
- Structured logs with a request ID or work item ID from the first task.

## 8. Task list

53 tasks: 49 build, 2 design and 2 decision, and task 54 added later. Until 2026-11-26 the list ran top to bottom. Since then the tasks for a demo come first: see "The order since 2026-11-26" below. The task numbers did not change.

### Rules for a task

1. **One result that can be checked.** The "how to check" line fits in one sentence.
2. **One main new idea.** Two new ideas means two tasks.
3. **Ceiling: one sitting.** The task can be discussed in one session and its whole diff read in one go. Starting number: about 400 lines to read and about 10 files, copied code included, lock files not counted. The number is adjusted after the first tasks.
4. **Floor: no setup-only tasks.** Setup joins the first thing that uses it.
5. **Thin slices, not layers.** A task cuts through the database, API and screen for one small feature. The exception is a pure-code piece that shows a result alone, such as the scorer.
6. **The product runs after every task.** A task depends only on finished tasks, and the type check passes.
7. **Too big means split in the plan step,** not during the build.

### Kinds of task

- **Build:** code. The result runs.
- **Design:** a doc. The result is a doc the user approves.
- **Decision:** a choice that affects several tasks or needs a test to answer. The result is lines in `decisions.md`. Other choices are settled in the discuss step of the build task that needs them.

"Needs" lists the tasks that must be finished first. "Decide then" lists the choices deliberately left for that task.

### The order since 2026-11-26: the demo first

The user wants a working product to show to their company as soon as possible. So the tasks on the path of the demo are done first, and everything else follows after the demo. The reason is in `decisions.md` under that date. Tasks 1 to 14 and 54 are finished.

**The demo:** HR creates a job, drafts and confirms its requirements, the CVs are read from the mailbox, and the candidates are shown best first with a proof line for every tick. Then HR changes a requirement and the ranking changes on the spot, at no AI cost (task 40, moved into the demo on 2026-11-26).

**1. Before the demo, in this order**

| Step of the demo | Tasks |
|---|---|
| Edit and confirm the requirements | 16 |
| Connect the mailbox and list the emails | 20, 21, 22 |
| List the emails folded by subject, HR leaves out what does not belong | 23, 24 |
| Fetch the CVs and check their files | 26, 27 |
| Read each CV with AI, with ticks and proof lines | 28, 29, 30, 32, 33 |
| Score, rank and show the candidates | 35, 36 |
| HR changes a kind, a "silent CV" mark or removes a requirement after CVs are read, with no AI cost | 40 |

Kept inside their tasks, not moved: masking (28), because the CV reading and the proof-line check are built around the masked text; and the small code tests of the scorer (35), masking (28) and the proof-line check (33), which cost no AI money.

**2. After the demo**

| Group | Tasks |
|---|---|
| The chat agent | 17, 18, 19, 37, 42, 47 |
| Evals and the model comparison | 15, 31, 34, 38, 52 |
| While the job is open | 25, 39, 41, 43, 44, 45, 46 |
| Closing, reuse and deployment | 48, 49, 50, 51, 53 |

The order inside "after the demo" is decided when the demo is done. Task 15 was started on 2026-11-26 and stopped after two decisions; they are in `decisions.md`. The company separation test, which has no task, also waits until after the demo and must exist before any pilot company's data does. Editing a job while it is a draft, and the redraft of the requirements after a changed job description, have no task either and also wait until after the demo.

A "Needs" entry still holds: no task before the demo needs a task after it.

### Foundation

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 1 | Table map | Design | none | The user approves a one-page doc of tables and how they link | The shape for candidates: one fact sheet per candidate, ticks per candidate per job. Where the status rows for queued work live |
| 2 | Repo root and API: workspaces, env file, logger, health check | Build | none | The type check passes and the health URL answers | Local folder, package manager, API port, the logger |
| 3 | Core package and worker | Build | 2 | The worker starts and logs a line using a core function | How `packages/core` is consumed in development: compiled to `dist` with a watch script, or read as source |
| 4 | Web app, and CORS in the API | Build | 2 | A page shows the API's health | Web port |
| 5 | Mailbox check: Google setup, mailsift over HTTP | Decision | none | A script lists five emails from the test mailbox | Google setup, the 7-day expiry risk on personal Gmail, where mailsift runs, its port |
| 6 | Supabase project, company tables, the script that creates companies and users, API sign-in check | Build | 1, 2 | One command creates a company with its owner, and a signed-in call returns the user's company | How we create companies and users, how migrations are applied to the new project |
| 7 | Web sign-in, sign-out, page protection. Also adds ESLint with the Next.js rules to the web app, and replaces the health page at `/` | Build | 4, 6 | A user signs in, and a signed-out visitor is sent to the sign-in page | Where a signed-in user lands. Whether the copied sign-in code needs changes for `cacheComponents` and `partialPrefetching` |
| 8 | Dashboard shell: menu and company name | Build | 7 | Two HR users of one company see their company, and a user of another company sees nothing of the first | Menu items |
| 9 | Redis and BullMQ basics: Redis installed, a demo work item queued by the API and run by the worker | Build | 3 | The demo item is shown as done | Redis version (check the BullMQ docs), queue names, how the demo result is shown, whether to add a BullMQ dashboard |
| 10 | Queue safety: retry limit, killed worker, duplicates, a delayed item, Postgres status kept in step | Build | 6, 9 | Each of the five cases is seen | Retry count and the wait between tries, when a stuck item is taken back, the shape of the status row |

### Job and requirements

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 11 | Create a job (step 1): form, list, job page, and the helper that always adds the company filter | Build | 8 | A new job with a title, a description, subject words and a posting date appears in the list and opens | Job statuses. A helper that always adds the company filter |
| 12 | Test set: job descriptions, fact cards, CVs, junk files | Design | none | A folder of files with an answer sheet, and the emails sent to the test mailbox | Which jobs, where the files live (real CVs stay out of git), the form of the answer sheet |
| 13 | AI wrapper: forced form, code check, cost log | Build | 3, 6 | A test call shows in the cost log | Starting model, the "no training on our data" provider rule, cost log columns. Check the current AI SDK docs first |
| 14 | AI drafts requirements (step 2, first half) | Build | 11, 13 | The job page shows requirements, each with its kind (must-have, preferred, nice to have) and its "silent CV" mark (ask the candidate, count as missing). A requirement holding two skills comes out as two | Inline call or work item |
| 15 | Eval runner and the requirements eval | Build | 12, 14 | One command prints a score | How a score is counted, where results are kept, the pass mark |
| 16 | Edit and confirm requirements (step 2, second half) | Build | 14 | HR adds, rewords, removes and re-marks requirements (kind and "silent CV" mark), and confirms. A list with no must-have cannot be confirmed. Nothing later can start before confirmation | Limits on requirement count and length |
| 17 | Chat panel with one read-only tool | Build | 13, 16 | The agent describes the job in a streamed reply | Agent model, step limit. Check the current AI SDK docs for tool calling first |
| 18 | Tools that change requirements, and the confirm click | Build | 17 | A chat message changes a requirement, its kind or its "silent CV" mark on screen | How the confirm click looks, which changes need it |
| 19 | Chat history saved per job | Build | 17 | History is still there after a page reload | What is saved (messages, tool calls), how much history is sent back to the model |

### Mailbox

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 20 | mailsift client: token made and cached, results checked | Build | 3, 5 | `npm run mailbox:check` lists emails through our client (changed on 2026-11-30 from "an API call lists emails") | Whether the token cache lives in Redis |
| 21 | Mailbox secret stored encrypted, settings screen | Build | 8, 20 | The settings screen shows the connected address, fetched through mailsift | How the secret is entered, how the encryption key is kept |
| 22 | List emails for a job through the queue (step 4, first half) | Build | 10, 12, 16, 21 | The saved rows match the mailbox: emails in the date range with a PDF or Word attachment and matching subject words | The list cap, the multiple-subject-phrase gap, whether to fix gaps in mailsift or work around them |
| 23 | The list of a job's emails, folded by same subject (step 4, first half) | Build | 22 | The screen shows the emails found, those with the same subject as one line with a count | How subjects are cleaned, where the folding is done, what a row shows |
| 24 | HR leaves emails out (step 4, second half) | Build | 23 | HR leaves out one email or a whole line and puts it back, and a left-out line stays left out after "Search again" | Where the left-out subjects are kept, what the button to CV reading asks of HR, whether "new" means "not seen by HR" |
| 25 | "Did not match" list (step 4, second half) | Build | 24 | HR pulls one email in or adds a subject word | How the list is fetched and capped |
| 26 | Fetch the emails that are in (step 5): a round of 50, one work item per email, per-mailbox speed limit, every email's reading status recorded | Build | 24 | The text of each email's files is saved, oldest first, and every email has its reading status | Settled in the task: 50 a round and one round at a time, a counter in Redis, text only, what "Leave out" does once reading has started |
| 27 | The free check (step 5): an email with no file that has text goes on the "could not read" list (changed on 2026-12-10 from "junk, duplicates, could not read list") | Build | 26 | An email whose files cannot be read is on the "could not read" list with its reason, and every other email goes on | Settled in the task: one check, a text counts from 200 characters, nothing is dropped by code, "could not read" is final, no junk check, and duplicates moved to tasks 28 and 29 |

### Reading and scoring

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 28 | Masking step and its tests | Build | 3 | Original and masked text are shown side by side, and the tests pass | How far to go on hiding names. The proof-line check later compares against this masked text. Duplicates, with task 29: whether two emails of one job are the same applicant, by the email address and phone the masking finds (moved here from task 27 on 2026-12-10) |
| 29 | Read one CV (step 6, first half): is it a CV, plus the fact sheet | Build | 13, 27, 28 | One CV becomes a card, with contact details masked and filled by code | Exact fact sheet boxes. Which of an email's files is the CV. Duplicates, with task 28: which of two emails of the same applicant counts, and what the other one's status is called |
| 30 | Read all CVs through the queue: side-by-side limit and retry on "slow down" | Build | 10, 29 | All cards appear, and a "not a CV" list and a "duplicates" list exist | Calls side by side, the wait on "slow down". Whether the "not a CV" list gets a "Read it anyway" button. What a wrong key or used-up credit does to a round |
| 31 | Eval: CV check, fact sheet, hidden instructions | Build | 15, 30 | The command prints a score | Pass marks |
| 32 | Ticks with proof lines (step 6, second half) | Build | 16, 30 | A second AI call, from the saved CV text and the job's requirements, returns one tick per requirement with a proof line, shown on each card (changed on 2026-12-11 from "the same call returns") | Tick wording rules, what proof "unclear" and "not met" need. Whether the call may use a cover letter or the email's message. What happens to a candidate's ticks when a newer CV replaces the older one |
| 33 | Proof-line check and its tests | Build | 32 | A made-up proof line is downgraded, and the tests pass | How close a match must be (spaces, case, line breaks) |
| 34 | Eval: ticks against the answer sheet | Build | 15, 33 | The command prints a score | How agreement is counted |
| 35 | Scorer and its tests (step 7) | Build | 3 | Who qualifies, who is dropped, the scores, the rank and which dropped candidates are offered (60% and the 10% limit) are correct, and the tests pass | Tie rules beyond "the earlier applicant". The rule itself was decided in task 54 |
| 36 | The list of qualified candidates (steps 7 and 8): cards, the first 10 and "Show more", the line of numbers, the "strong candidates were dropped" option, "Remove" and "Add to list", full CV one click away, HR's notes | Build | 33, 35 | Qualified candidates show best first with ticks, proof lines and the reason for each rank; a dropped candidate shows only behind the option, with the reason | Card layout, where HR's notes and HR's "Remove" or "Add to list" choice are saved, whether a removal can be undone, the remark lines on a card |
| 37 | Agent tool: explain a ranking | Build | 18, 36 | The agent explains why a candidate is third | None so far |
| 38 | Eval: top five against a person's pick | Build | 15, 36 | The command prints the overlap | Who makes the person's pick |
| 39 | Rounds and limits (section 4) | Build | 36 | A round stops at 50 CVs and asks "Read 50 of 340. Read the next 50?". The next round's lists are built from everything read so far, with the new candidates marked. The job budget is enforced, and HR sees how many are unread | How screens show progress, cap values |

### While the job is open

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 40 | Free changes (section 5, no AI cost): a requirement's kind, its "silent CV" mark, requirement removed | Build | 36 | The rank changes from saved ticks and the cost log stays empty | None so far |
| 41 | Sort and filter on fact sheet boxes (section 5, no AI cost) | Build | 36 | "Prefer Lahore" re-sorts the list | Which fact sheet boxes can be filtered |
| 42 | Agent tools for the free changes | Build | 18, 40, 41 | A chat message does the same as the buttons | None so far |
| 43 | Re-tick for an added or reworded requirement (section 5, small AI cost) | Build | 36 | One new tick per candidate from saved CV text after a confirm click. Candidates clearly out are skipped | What counts as "clearly out" |
| 44 | Large rewrite, and the agent tool with confirm (section 5) | Build | 18, 43 | A large rewrite re-runs all ticks, and the agent asks for the click before spending | What counts as a large rewrite |
| 45 | New mail when HR opens the job (section 5) | Build | 39 | A new application is picked up once and only once and runs through steps 5 to 7 | How "once and only once" is guaranteed |
| 46 | Daily check as a repeating work item, and telling HR (section 5) | Build | 10, 45 | The item runs on time, and HR is told only if someone beats the shortlist | Check time, how HR is told, and the check that closes stuck runs by itself (moved here from task 22) |
| 47 | Agent mail questions over MCP | Build | 18, 21 | The agent connects to mailsift as an MCP client and answers "did this person send anything last week?" | Which mailsift tools the agent may use, cost and step limits. Check the current AI SDK docs for the MCP client first |

### Closing and reuse

| # | Task | Kind | Needs | How to check | Decide then |
|---|---|---|---|---|---|
| 48 | Close a job (section 6) | Build | 36 | Closing stops reading, keeps candidates above the bar with HR's notes, deletes those below it, keeps the email ID list, and sets a keep-until date | The score bar, the keep-until period, the same-person rule |
| 49 | Saved candidates scored in a new job (step 3) | Build | 48 | HR picks a past job and confirms, and its saved candidates are scored before any mail is read | How saved candidates are shown beside new ones, whether a job that is still open can be picked, whether ticks can be reused for unchanged requirements |
| 50 | Reopen a job (section 5, more openings later) | Build | 48 | Unchanged ticks are kept, and only new requirements and new mail are processed | None so far |
| 51 | Delete on request, and expiry (section 6) | Build | 48 | A candidate is deleted on request, and expired data is removed | When expired data is removed |
| 52 | Model comparison and real cost per 200 CVs (section 7) | Decision | 34, 38 | The numbers are recorded and the stronger-model question is answered | Whether a stronger-model check is needed |
| 53 | Pilot checklist and deployment target (section 11) | Decision | all | The eight checks in section 11 of the product flow pass | Deployment target, where Redis is hosted |

### Notes on the list

- **A decision task was added on 2026-11-24, to be done right after task 12 and before task 13: how the lists are decided after each round.** It is task 54, so no other number changes. Kind: decision. Needs: 12. "Kept out" means not shown to HR in the relevant list. How to check: the rule is written in `decisions.md`, and applied by hand to the answer cards of the test set it puts the right people in the relevant list and leaves the right people out of it. Decide then: whether an unclear must counts as missing; where a must that is only mentioned puts a candidate; the point values; how many candidates each list shows first; what HR can keep or drop by hand; whether HR still picks strict or lenient. It takes these choices out of task 35, which then only builds the scorer.
- **Task 54 was finished on 2026-11-25.** The rule is in `decisions.md` under that date and in steps 2, 7 and 8 of the product flow: three kinds of requirement, a "silent CV" mark on each, no strict or lenient, a candidate with a missing must-have is dropped, and the strong dropped ones are offered behind one option. The rows of tasks 14, 16, 18, 35, 36 and 40 were changed to match. **Task 36 grew** (the list, the line of numbers, the dropped option and two buttons) and is likely over the size ceiling; it is split in its plan step.
- **Task 22 was finished on 2026-12-08,** built in five parts. What it settled for other tasks: the mail search lists only emails with a PDF or `.docx` file, so an email with a `.doc`, only a link or no file never reaches the free checks (task 27); the check that closes stuck runs by itself moved to task 46; "List more" at the limit of 1,000 emails and moving a job's list to another mailbox have no task and wait until after the demo; a new subject in mail that arrives after HR picked the groups is decided in task 24. The queue demo of tasks 9 and 10 is removed. The lines are in `decisions.md` under that date.
- **Task 23 was finished on 2026-12-09,** built in three parts and reworked on the screen. Tasks 23 and 24 changed on the way: "group by subject, HR ticks the groups to include" became "the list folded by subject, everything is in, HR leaves out". What it settled for other tasks: the choice is a mark on an email's row, and a line HR left out stays left out for later mail with the same cleaned subject (task 24); the names of an email's PDF and Word files are kept, against a decision of task 22; a wider folding rule, a tool that cleans every stored row again and stored counts have no task and wait for a pilot mailbox. The lines are in `decisions.md` under 2026-12-08 and 2026-12-09.
- **Task 24 was finished on 2026-12-09,** built in three parts. What it settled for other tasks: the mark `job_emails.left_out_at` is the one thing a later step reads to know whether an email is in, so task 26 fetches "the emails of the job whose mark is empty"; nothing is confirmed on the Applications page, so the click that starts the reading and spends AI money belongs to step 3 (tasks 26 and 30) and shows how many emails will be read; a job opens on Applications until task 26 changes one line in `apps/web/src/lib/job-steps.ts`; a database function is written only where several steps must happen as one, now a rule in `CLAUDE.md`. Moved to other tasks: emails that come in or are put back after reading has started, and "Leave out" on an email that was already read (26 and 30); "new" as "not seen by HR" (45). Without a task: ending "left out for later mail" on a line with some emails back in, a "Hide left out" switch, and a code test for the database functions. The lines are in `decisions.md` under 2026-12-09.
- **Task 26 was finished on 2026-12-10,** built in four parts. What it settled for other tasks: CV reading is one queue and one work item per email, and the item takes its email the whole way; task 26 built the item with its first step, and tasks 27 to 33 each add their step to the same item (`fetchJobEmail` and the handler `cv-reading.handler.ts`), each saving before the next begins. So task 30 is no second piece of queue work: the queue, the rounds, the retries and the speed guard for Gmail exist, and task 30 adds the AI step's own limits. The text of an email's files is in `job_email_files`, one row per file, and which file is the CV is for tasks 27 and 29. An email's reading status has the words waiting, queued, fetched, failed and not_in_mailbox; a task that adds a finished result adds its word, and adds it to the two "Leave out" functions, which undo a midway email and only hide a finished one. The CV reading page has only its button; the page is built with the task that first makes a number on it true. Left for later: the duplicate whose kept email is left out (27), whether the AI also reads the email's message and links hidden behind a word (29), line breaks in the proof-line check (33), a status for a candidate who declined (36), a round that can never go on (46), and mailsift hiding Gmail's "too fast" (before the pilot).
- **Task 27 was finished on 2026-12-10,** built in two parts, and it became smaller than its row said. What it settled for other tasks: the free check is one question, "does at least one PDF or Word file of the email have text" (a text counts from 200 characters), asked at the moment the fetch is saved, so `fetched` now means "passed the check" and the AI step never gets an email without text; an email that fails it is finished as `could_not_read`, with its reason in `reading_error`, and is never read again; nothing is dropped by code, so a newsletter or an invoice with a PDF reaches the AI's "is this a CV?" (task 29); duplicates are not looked for, and moved to tasks 28 and 29 as an open point; the two "Leave out" functions name the midway statuses, so a task that adds a finished result changes nothing in them. Of the CV reading page the first tile exists, "Could not be read", with a popup (`ListDialog`) that later lists can use; the main card and the other tiles are still to build. The lines are in `decisions.md` under that date.
- **Task 28 was finished on 2026-12-11,** built in two parts, and its code was made simple again the same day. What it settled for other tasks: masking hides email addresses, long numbers (a phone or an ID number, both as `[NUMBER]`) and passport numbers, and never a date; names are not hidden, which answers the row's "how far to go on hiding names"; nothing masked is saved, so a caller hands the original text to the wrapper with `mask: true`, and the wrapper gives the texts as sent to the caller's check, which is what the proof-line check compares against (task 33). `maskText` gives back the email addresses and the phones it found, for the contact boxes of task 29. Duplicates were not touched and wait for task 29 alone. For task 29: an ID number that starts with 0 is given back as a phone. The lines are in `decisions.md` under that date.
- **Task 29 was finished on 2026-12-11,** built in two parts. What it settled for other tasks: a CV is read by two AI calls, not one; task 29 built the first (is it a CV, and the fact sheet) and task 32 builds the second (the ticks), as its own step of the same work item, from the saved text; so tasks 43, 44 and 49 use that second call alone. A candidate is one row of `candidates` per job, with no `applications` table and no person across jobs; ticks will point at a candidate. Duplicates are settled: the same email address in the CV within one job, the newest CV wins, the rule applied in one database function at the save. An email's reading status has three more finished words, `candidate`, `not_a_cv` and `duplicate`; the two "Leave out" functions needed no change. Which file of an email is the CV is said by the AI, from the first three files with text, each cut at 20,000 characters. Task 30 no longer builds the reading through the queue, which exists; it adds the limits of the AI calls and the lists "Not a CV" and "Duplicates". Left for later: whether the ticks call may use a cover letter or the email's message, and a replaced candidate's ticks (32); the cards (36); the model's counting of years, the thinking level and the real CVs' answer cards (31). The lines are in `decisions.md` under that date.
- **Task 30 was finished on 2026-12-15,** built in four parts, and it became two things: the limits of the AI calls, and the whole CV reading page. What it settled for other tasks: trouble with the AI service as a whole never fails an email. "Slow down" starts one pause of every AI call, kept in Redis by the wrapper, and an item is put aside for it without losing a try, at most three times; a wrong key or used-up credit stops the round at once. So task 32 adds its call to the same item and gets all of that for nothing, through the wrapper. No counter stands in front of the AI calls: the limit is the queue's, 10 emails per worker program under a ceiling of 30 for all of them, set from the account's limits (2,000,000 tokens a minute); the ceiling is looked at again when task 32 doubles the calls per CV. Rounds take turns by a number on each item. Step 3 has its page: the main card, five tiles (Candidates, Not a CV, Duplicates, Could not be read, Had a problem), one popup for the lists, "Try again" and "Read it anyway", and a banner for a round that stopped for the AI service; task 32 changes what "read" means on it, and task 36 gives the Candidates tile its way on and switches "Next" on. One icon marks AI at work in every step. Left for later: what a changed requirement list costs once ticks exist, with the check in `reopen_job_requirements` (32); pushed progress (17); a stricter rule for the turns (no task). The lines are in `decisions.md` under that date.
- **The company separation test has no task.** It was planned for task 6, moved to task 11 on 2026-11-18 and taken out of task 11 on 2026-11-24. When it is built, and how it stays safe beside real data, are open points in `decisions.md`. Recommended: its own small task before task 26, the first task that stores CV text.
- **Near the size ceiling:** tasks 2, 6, 26, 29 and 32. Any that prove too big are split in their plan step.
- **Near the floor:** tasks 25 and 42. They can be merged into 24 and 40 when reached.
- **The user's hand work:** task 5 (Google setup), task 9 (the Redis install commands) and task 12 (the real CVs). Tasks 5 and 12 need no code and can start at any time.
- **Pure-code tasks** 28 and 35 need only task 3 and could be done earlier if useful.

## 9. mailsift facts that affect the tasks

Checked in the mailsift code on 2026-11-12 (`/home/hammadahmad/Documents/mail-sift/mailsift`).

- Over HTTP it is stateless: `POST /mcp` with `Authorization: Bearer <server key>` and `X-Mail-Token: <Google access token>`. One running server can serve every company's mailbox.
- Our backend must hold the mailbox refresh token and our Google client ID and secret, create the one-hour access token, and keep it in memory until 5 minutes before it ends (task 20; first written as "cache it for about 55 minutes").
- Results come back as JSON inside a text field. Our client parses and checks it (task 20).
- `collect_mail` cannot fetch a chosen list of emails. After HR picks groups, we fetch each email with `get_email` and keep our own queue and bookmark (task 26).
- `search_mail` lists newest first only, up to 100 per page, and fetches each message in full to build the list. We sort oldest first ourselves (task 22), and ask for 50 a page since task 26: a page of 100 costs about 6,000 of Gmail's units, a mailbox's whole allowance for a minute.
- The subject filter means "all these words". Since 2026-12-08 (task 22) mailsift also has `subject_any`, a list of phrases of which one must match, cleaned by mailsift itself and built into one Gmail search. `raw_query` is not used.
- Since the same day an email in a list carries `received_at`, the time Gmail received it, beside `date`, the time the sender's mail program wrote.
- It never searches Spam or Trash: `-in:spam -in:trash` is added to every search.
- Gmail reads a plain date in a search as midnight on the west coast of the USA (Google's own page), so a job's search asks from one day before its posting date. A search may go back 365 days at most.
- Not supported: `.doc` files and scanned PDFs (`NO_TEXT_LAYER`). A scanned PDF feeds the "could not read" list (task 27). An email whose only file is a `.doc` is never listed since task 22, because the search asks for PDF and `.docx` only.
- It has no speed limit across requests. Our worker limits calls per mailbox (task 26): a counter in Redis, in Gmail's units, asked before every search page and every email fetch.
- `get_email` with `attachments: "text"` gives one email with the text of each file (task 26). It downloads every attachment, a signature picture too. It cannot leave out the email's own message, so we ask for it cut to one character. A file it cannot read comes with a reason: `NO_TEXT_LAYER`, `PARSE_FAILED` (also when the download from Gmail failed) or `ATTACHMENT_UNSUPPORTED` (over 10 MB, or an unknown kind). A Gmail 403 becomes `AUTH_TOKEN_INVALID`, also the 403 Gmail sends over its limit.
- Its Docker image has never been built, and the bookmark feature awaits a manual check. Neither blocks local work.

## 10. How to check the work

**Every task**
- The "how to check" line in the task table is done by hand and seen on screen, in the database or in a doc.
- For build tasks, `npm run typecheck` passes.
- `docs/status.md` is updated in the wrap-up.

**Tests and evals**
- Tests are written inside the task that builds the piece (tasks 28, 33, 35). The company separation test is written in task 11, with the first table that holds company data.
- The eval runner is built in task 15. Later evals are tasks 31, 34 and 38.

**Company separation (from task 8 on)**
- Sign in as a user of a second company and confirm none of the first company's jobs, candidates or chat appear.

**The whole product (task 53)**
- Run the eight checks in section 11 of the product flow document against the development mailbox: grouped subjects match the mailbox, junk never appears as a candidate, proof lines match real CVs for 20 candidates, HR's own top five is compared with the product's, changes trigger no re-fetching, a new application is picked up once, closing deletes below-bar candidates, and the real AI cost per 200 CVs is recorded.

## 11. First step

Task 1, the table map. It is a doc only. Then task 2, where we settle the local folder, the package manager, the API port and the logger before any code.

The user can start the hand work for task 5 (Google setup for the test mailbox) and task 12 (collecting about 10 real CVs with permission) at any time.
