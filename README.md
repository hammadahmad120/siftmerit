# Siftmerit

An AI hiring tool for small and mid-size companies. HR gives a job description. Siftmerit finds the matching CVs in the company's mailbox, scores each one against the job's requirements, drops the ones that miss a must-have, and shows the rest best first, with a line from the CV as proof for every tick.

> **Work in progress.** The first step of a job (requirements), the mailbox connection and the search that lists a job's emails work today. Reading CVs, scoring and the chat agent are not built yet. See [What works today](#what-works-today).

## Contents

- [What works today](#what-works-today)
- [How it fits together](#how-it-fits-together)
- [What you need](#what-you-need)
- [Setup](#setup)
- [Running it](#running-it)
- [First walk through the product](#first-walk-through-the-product)
- [Commands](#commands)
- [Repo layout](#repo-layout)
- [Rules to know before changing code](#rules-to-know-before-changing-code)
- [Docs](#docs)
- [Problems you may hit](#problems-you-may-hit)
- [License](#license)

## What works today

| Part of the product | State |
|---|---|
| Sign-in, sign-out, one company per user, companies kept apart | Built |
| Create a job (title, job description, subject words, posting date) | Built |
| Step 1, requirements: the AI drafts them, HR edits them on a board of three columns (must-have, preferred, nice to have) and confirms | Built |
| Settings: HR connects the company's Gmail mailbox (read-only), with a live test, reconnect and disconnect | Built |
| Step 2, first half: search the mailbox and list a job's emails (subject, sender, date) | Built |
| Step 2, second half: group the emails by subject, HR picks the groups | Next |
| Step 3, read the CVs and tick each requirement, with proof lines | Not built |
| Step 4, the candidate list, best first | Not built |
| Chat agent (tool calling, MCP) | Not built |

The exact state, updated after every task, is in [docs/status.md](docs/status.md). The task list and its order are in [docs/tech-plan.md](docs/tech-plan.md), section 8.

## How it fits together

One repo with four parts, joined by npm workspaces.

```
Browser  --->  Web app (Next.js, port 3100)    sends the pages
Browser  --->  Supabase                        sign-in and sign-out only
Browser  --->  API (Express, port 4100)        every piece of data, with the sign-in token
API      --->  Redis (BullMQ queue)            adds a work item for long work
Worker   --->  Redis                           takes work items out and runs them
Worker   --->  OpenAI                          the AI calls, through one wrapper
API, Worker  --->  mailsift (MCP over HTTP)  --->  Gmail, read-only
API, Worker  --->  Supabase (Postgres)         all saved data
```

| Part | Folder | Job |
|---|---|---|
| Web app | `apps/web` | Next.js 16, React 19, Tailwind 4. The screens. It talks only to the API. |
| API | `services/api` | Express. Checks who is calling and which company they belong to, answers short requests, queues long work. |
| Worker | `services/worker` | Takes work items from the queue, runs them, saves their status. Makes the AI calls and searches the mailbox. |
| Core | `packages/core` | Shared code for the API and the worker: the AI wrapper, the queue, the mailsift client, the repositories, the helper that keeps companies apart, the secret encryption. |

Two things live outside this repo:

- **[mailsift](https://github.com/hammadahmad120/mailsift)**: a separate read-only Gmail server (MCP over HTTP). Siftmerit never talks to Gmail itself.
- **Supabase**: the hosted Postgres database and sign-in service.

## What you need

| Thing | Why | Note |
|---|---|---|
| Node.js 24 | Runs every part | The version the repo is developed on. |
| Redis 6.2 or newer | The work queue | On this machine, port 6379. Ubuntu's own package is too old; use Redis's official package source. |
| A Supabase project | Database and sign-in | The free plan is enough. |
| An OpenAI API key | The AI calls | The worker does not start without it. A requirements draft costs about $0.0004. |
| A Google Cloud project | Lets the app read a Gmail mailbox | Only for the mailbox connection. The API does not start without its two settings. |
| A Gmail mailbox for testing | The mailbox HR connects | Not your main mailbox, if you can avoid it. |
| mailsift, cloned beside this repo | Reads the mailbox | Needs Node.js 20 or newer. |

## Setup

### 1. Install

```bash
git clone https://github.com/hammadahmad120/siftmerit.git
cd siftmerit
npm install
cp .env.example .env
```

One `npm install` at the root installs every part. There is one `.env` file, at the repo root, for all of them. `.env.example` explains every setting; a line is switched on by removing the `#` in front of it.

### 2. Supabase

1. Create a project. When asked, leave the Data API on, switch "Grant API access to new tables automatically" off and "Enable RLS on new tables automatically" on.
2. Under Authentication, switch public sign-up off. Users are made only by a command (step 6).
3. Open the SQL editor and apply every file in [supabase/migrations/](supabase/migrations/), **in the order of their names**, one at a time: paste the file, run it. Each file applies completely or not at all, and never twice.
4. Fill these lines in `.env`:

```
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

The two `NEXT_PUBLIC_` lines must hold the same values as the first two. The secret key never gets that prefix: settings with it are handed to the browser.

### 3. Redis

Install Redis and check that it answers:

```bash
redis-cli ping     # PONG
```

The default address `redis://127.0.0.1:6379` needs no line in `.env`.

### 4. OpenAI

Make a key at platform.openai.com and set `OPENAI_API_KEY` in `.env`. In the same dashboard, switch data sharing off before any real CV is sent. The model (`gpt-6-luna` by default) is a setting.

### 5. The mailbox: Google, mailsift and the encryption key

The API does not start without these four settings, even if you never open the Settings screen.

1. **Google Cloud project.** In the Google Cloud console: switch the Gmail API on; set the user type to External and leave the publishing status on Testing; add your test mailbox as a test user; ask for the permission `gmail.readonly` only. Create a client of the type "Web application" with this authorized redirect URI, letter for letter:

   ```
   http://localhost:3100/settings/mailbox/callback
   ```

   Put its two values in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Google shows the secret only once.

2. **mailsift.** Clone [mailsift](https://github.com/hammadahmad120/mailsift), set it up as its own README says, and copy one key from `MCP_SERVER_KEYS` in its `.env` into ours as `MAILSIFT_SERVER_KEY`.

3. **The encryption key.** Mailbox secrets are encrypted before they are saved. Make the key and set it as `MAILBOX_SECRET_KEY`:

   ```bash
   openssl rand -base64 32
   ```

   If this key is lost or changed, the stored secrets cannot be read and each mailbox is disconnected and connected again.

### 6. A company and its first user

There is no sign-up page. A company and its users are made from the command line:

```bash
npm run company:create -- --company "Acme Trading" --email you@example.com --test
```

It prints a password once. `--test` marks a test company. More users: `npm run company:add-user -- --company <short name> --email <email>`.

## Running it

Each in its own terminal, from the repo root:

```bash
npm run dev:api       # the API, http://localhost:4100/v1/health
npm run dev:worker    # the worker
npm run dev:web       # the web app, http://localhost:3100
```

And mailsift, from its own folder:

```bash
npm run dev:env -- --http     # port 3000
```

All of them restart when a file changes. Core is read as TypeScript source, so a change in `packages/core` restarts the API and the worker with no build step.

A wrong or missing setting stops a part at start with a message that names the setting.

## First walk through the product

1. Open `http://localhost:3100` and sign in with the user from step 6.
2. **Jobs > New job.** Give a title, paste a job description, add subject words and a posting date. The job is saved as a draft.
3. On the job's page click **Draft requirements**. The API queues the work, the worker makes one AI call (about $0.0004) and the list appears on a board of three columns. Move, reword, add and remove cards; every change is saved at once.
4. **Confirm requirements** opens the job. "Edit requirements" takes it back to a draft.
5. **Settings > Connect mailbox.** Sign in to the test mailbox at Google and click Allow. Settings shows the connected address and tests the connection each time it opens.

6. Open the job's **Applications** step and click **Search mailbox**. The worker lists the job's emails from the mailbox, and the page shows how many were found. mailsift must be running.

Nothing reads CVs after that yet.

## Commands

Run from the repo root.

| Command | What it does |
|---|---|
| `npm run dev:api` | Starts the API on port 4100. |
| `npm run dev:worker` | Starts the worker. |
| `npm run dev:web` | Starts the web app on port 3100. |
| `npm run typecheck` | Type check of all four parts. |
| `npm run lint` | ESLint for the web app. A warning fails it. |
| `npm test` | The code tests (Node's own test runner). |
| `npm run company:create -- --company "<name>" --email <email>` | Creates a company and its owner. |
| `npm run company:add-user -- --company <short name> --email <email>` | Adds a member to a company. |
| `npm run ai:check -- --company <short name>` | **Costs money.** One tiny real AI call through the wrapper; prints the answer and its row in the cost log. |
| `npm run requirements:try -- --company <short name> --job <job ID>` | **Costs money.** Drafts one job's requirements without the queue. |
| `npm run test-set:send` | Prints the test set's emails and sends nothing. With `-- --send` it sends them to the test mailbox. |
| `node test-set/build.mjs` | Remakes the test set's CVs and answer cards from the fact cards. |

## Repo layout

```
apps/web/              Next.js screens
services/api/          Express API: routes -> controllers -> services -> repositories
services/worker/       Takes work items from the queue and runs handlers
packages/core/         Shared logic for the API and the worker
supabase/migrations/   SQL files, applied by hand in order
test-set/              Made-up CVs, junk files, their answer cards, two job adverts,
                       and the script that makes them
docs/                  How it works, what is planned, and why
```

The test set also has 10 real CVs in `test-cvs/`. That folder is ignored by git and is not part of this repo.

## Rules to know before changing code

The full list is in [CLAUDE.md](CLAUDE.md), which also holds the working rules for Claude Code, the tool most of this repo is built with. The ones that bite first:

- **Words.** A "job" is a hiring job. Background work is a "work item". Code says `tenant`; screens say "company".
- **Companies are kept apart by our code.** The API and the worker use Supabase's secret key, which goes past the database's row rules. So every repository function takes the company's ID and reaches a table only through the helper `forTenant` in `packages/core`. The company comes from the signed-in user, never from the request.
- **The browser talks only to the API,** never to the database. Sign-in is the one exception.
- **Every AI call goes through the one wrapper** in `packages/core/src/ai/`. It checks the answer by code and logs the cost.
- **Long work is queued,** never run inside an API request. A work item holds IDs only, and every handler is safe to run twice.
- **Logs hold IDs only.** No CV text, email content, names, contact details or keys.
- **Database changes are SQL files** in `supabase/migrations/`, forward only, each wrapped in `begin` and `commit`. Never make a table by hand in Supabase's website.
- **Not used on purpose:** LangChain, LangGraph, a component library, embeddings, vector search.
- `npm run typecheck` and `npm run lint` must pass before a change is done.

## Docs

| File | What it holds |
|---|---|
| [docs/developer-guide.md](docs/developer-guide.md) | How the built product works, part by part: the flow, the reasons and the traps. Start here. |
| [docs/status.md](docs/status.md) | What is finished and what is next. |
| [docs/product-flow.md](docs/product-flow.md) | What the product does, step by step. |
| [docs/tech-plan.md](docs/tech-plan.md) | The tools, the structure and the task list. |
| [docs/table-map.md](docs/table-map.md) | The database tables and how they link. |
| [docs/decisions.md](docs/decisions.md) | Every decision with its reason, and the open points. |
| [docs/test-set.md](docs/test-set.md) | The test set: the two jobs, the CVs and the answer cards. |

## Problems you may hit

- **The API stops at start.** Read the message: it names the missing setting. The three Supabase settings and four mailbox settings have no default.
- **Sign-in works, but every API call answers 401.** The `NEXT_PUBLIC_SUPABASE_` pair differs from `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Restart `npm run dev:web` after changing them.
- **`redirect_uri_mismatch` at Google.** The return address differs from the one on the Google client, even by one letter or a slash. The API builds it from `CORS_ORIGIN` plus `/settings/mailbox/callback`.
- **Settings shows "Access ended" after a week.** While the Google project is in "Testing", a mailbox secret ends after 7 days. Click "Reconnect" and sign in to the same mailbox.
- **Settings shows "Not checked".** mailsift is not running, or Google could not be reached. mailsift listens on `127.0.0.1:3000` only, the port a new Next.js project also picks.
- **"Draft requirements" stays on waiting.** The worker is not running, or Redis is not.
- **A free Supabase project is paused when it sits idle.** Switch it back on from Supabase's website.

More traps, per part, are in [docs/developer-guide.md](docs/developer-guide.md).

## License

[MIT](LICENSE)
