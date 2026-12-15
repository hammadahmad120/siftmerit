# Hiring product: agreed flow (product decisions only)

This is a record of product decisions from a discussion on 2026-11-12. It covers **what the product does**, not how it is built. The next session picks the tools, technologies and architecture. Nothing has been built yet.

How this was discussed, and how to continue: plain simple words, honest neutral advice (say when an idea is weak), discuss first and only write a plan when asked.

## 1. Context

**The problem.** Small and mid-size companies get CVs by email. HR opens them one by one, compares each to the job description in their head, and tracks good ones in a spreadsheet. Good candidates get buried, and it is slow.

**The product.** An AI-powered hiring tool. HR gives a job description, and the product finds the matching CVs in the company mailbox, scores them against the job's requirements, and shows the best ones with proof.

**Scope of the first version.** Finding, sorting and tracking CVs. Forwarding to hiring managers, interview scheduling, feedback and offers come later.

**What exists today.**

| Thing | Where | State |
|---|---|---|
| InstantBot | `/home/hammadahmad/Documents/General-Chatbot/InstantBot` | Multi-company document chatbot platform. Has **Document Scout**: upload documents to a collection, give a brief, get ranked documents with a per-requirement check. |
| mailsift | `/home/hammadahmad/Documents/mail-sift/mailsift` | Read-only Gmail MCP server. Searches mail and returns clean text, including PDF and Word attachments as text. Phases 0 to 5 done. |

## 2. Setup decisions

- **Separate product.** Not built inside InstantBot, because InstantBot must stay free of hiring-specific logic and wording.
- **mailsift stays its own server**, used by the new product.
- **Scout is copied, not shared.** The useful Scout pieces are copied into the new product now. Anything that does not fit is left behind. Scout is removed from InstantBot later. While both copies exist, avoid improving Scout inside InstantBot.
- **Mostly a fixed workflow, with a small agent on top.** The workflow does the repeated work. The agent talks with HR in a chat panel and re-runs workflow steps. The agent is not a long-running process: a job is saved data, and the agent wakes when HR sends a message.
- **Backend code fetches the mail.** No AI is used to find or pick emails.
- **Pilot companies only.** No public sign-up. Accounts are set up by us. The mailbox is connected by the company itself: HR clicks "Connect mailbox" on the Settings screen and gives Google's Allow click (changed on 2026-11-30; before, the mailbox connection was set up by us too). One mailbox per company. Each company's data is still kept fully separate from day one.
- **Interface:** normal screens plus a chat panel.

## 3. The flow

### Step 1: HR starts a job
HR enters:
- a title, the job's short name in the job list (required)
- the job description, as free text (required)
- subject words, as one or more phrases (required)
- the posting date (optional, defaults to one week back, and at most 90 days back)

The title was added on 2026-11-24. The limit of 90 days was set on 2026-12-08 (task 22); before, it was 365. The reasons are in [decisions.md](decisions.md).

### Step 2: Requirements are agreed
HR clicks "Draft requirements" on the job's page. Creating a job drafts nothing. The AI then pulls the requirements out of the job description and gives each one two marks:

- **Its kind:** **must-have**, **preferred** (strongly wanted) or **nice to have** (an extra). Always exactly one of the three.
- **What a silent CV means:** "ask the candidate" (a city, a language, a soft skill: things people leave off a CV and one question settles) or "count as missing" (a skill, the years of experience, the domain: things a CV must show).

A requirement that holds two different skills ("Python, and TypeScript or JavaScript") is written as two requirements. Alternatives ("n8n, Make or Zapier") and one skill area named with its examples stay one requirement. The AI keeps must-have for deal-breakers and usually gives three to five.

A draft is offered only while the job has no requirements: the same job description gives nearly the same list again, and a new draft would wipe HR's own changes.

HR edits the list, changes any kind or mark, adds or removes requirements, and confirms. Every change is saved at once. The list needs at least one must-have. No CV is read before HR confirms.

The confirm opens the job and unlocks the next step. A confirmed list is read-only. Until a CV is read, HR can go back to editing; a popup first says what going back costs. After CVs are read, the list is changed as section 5 describes.

On the screen a job is worked on in steps, one at a time: Job, Requirements, Applications, CV reading, Candidates. A step that waits for an earlier one is shown as locked.

Changed on 2026-11-25. Before that there were two kinds (must, nice to have) and HR picked strict or lenient. The click and the splitting rule were added on 2026-11-26 (task 14); the editing, the confirm, going back and the steps on the same day (task 16), which also took back the redraft of task 14. The reasons are in [decisions.md](decisions.md).

### Step 3: Saved candidates from past jobs (HR's choice)
When creating a job, HR can pick past jobs to bring saved candidates from. HR confirms before any AI is used. Those candidates are then scored against the new requirements from their saved CV text, before any mail is read. Nothing is checked automatically.

Changed on 2026-11-17. Before that, every saved candidate was checked against every new job. The reason is in [decisions.md](decisions.md).

### Step 4: Emails are found, and HR leaves out what does not belong (no AI)
1. HR clicks "Search mailbox" on the job's Applications page. Code then lists the emails in the date range that carry a PDF or Word (`.docx`) file and whose subject **contains** the words of one of the job's subject phrases. It is not an exact match. Only light details are kept: the subject, the sender, the time the mailbox received the email and the names of its PDF and Word files. No bodies, no attachments. An email with an old `.doc` file, only a link to a CV, or no file is not listed. The search starts one day before the posting date, so that nothing of the posting day is lost in any time zone. Spam is not searched, and the page tells HR to look there.
2. The page lists the emails found. Emails with the same subject are shown as one line with a count, for example "Application for Accountant (64)", which opens to show its emails; an email whose subject no other email has is a line of its own. "The same" ignores capitals, extra spaces, "Re:" and "Fwd:" in front, and the sender's own name after the last dash or colon. Every email shows its sender, the sender's address, the name of its file, when it was received, and a link that opens it in Gmail. A search box filters the list.
3. Every listed email is in from the start. HR leaves out what does not belong: one email, or a whole line. Leaving out deletes no email from the list and can be undone. The product never opens an email that is left out. Once reading has started there is one rule, by how far the email got: an email the product is finished with (a candidate, not a CV, could not be read, skipped) is only hidden, and "Put back" shows it again with the same result at no cost; an email that is midway has its work undone, its saved text is deleted, and after a "Put back" a later round reads it like new mail.
4. A "did not match" list (subjects and senders only) stays available, so HR can pull one in or add another subject word.
5. Later mail that matches the subject words is in too. A line that HR left out as a whole stays left out: later mail with the same subject is left out by itself, and HR is shown that. It holds only while every email of the line is left out; when HR puts one of them back, later mail with that subject is in again.
6. Nothing is confirmed in this step. The heading of the list says how many emails are listed and how many are left out, and HR goes on with "Next" once a search has ended and at least one email is in. The click that starts the reading, and spends AI money, is made in the next step.

The last two sentences of item 3 were added on 2026-12-10 (task 26). Item 6 was reworded the same day (task 27): the bar under the page no longer says "21 of 23 will be read", which read as "will be read again" once a round had run. Item 1 was sharpened on 2026-12-08 (task 22): the click, the file kinds, the first day and Spam. Items 2, 3 and 5 were changed on 2026-12-08 and 2026-12-09 (task 23): before, HR ticked the subject groups to include, and later mail came in only when its subject was in a ticked group. The file names are kept since 2026-12-09. Items 3 and 5 were built in task 24 on 2026-12-09, and item 6 was added with it: mail keeps arriving, so the list is never final and is not confirmed. The second sentence of item 5 was added the same day, after the wrap-up. The reasons are in [decisions.md](decisions.md).

### Step 5: Free code checks (no AI)
- First the email is fetched. HR's click on "Start reading" starts a round, and each email of it is fetched from the mailbox by itself. Of an email the product keeps the text of its PDF and Word files, each file on its own: never a file, and not the email's own message. HR opens the original in Gmail. Which file is the CV is decided later.
- An email that could not be fetched on three tries is not counted as read and is not picked again by itself: the page says "1 had a problem", and HR tries it again, with "Try again" on that email or "Try all again" (the buttons since 2026-12-15, task 30). An email that is no longer in the mailbox is a result, not a problem. When the mailbox itself cannot be read, the round stops with that reason and its emails wait.
- Then one free check, by code: does at least one PDF or Word file of the email have text? A text counts from 200 characters on. If yes, the email goes on to the next step. If no, it goes on a **"could not read"** list for HR, with the reason: a scanned page or no text, a file that could not be opened, a file over 10 MB, or no PDF or Word file at all. HR opens such an email in Gmail. The result is final: the product does not read that email a second time, and an applicant who sends the CV again writes a new email, which is read like any new mail.
- Nothing is dropped by code. A newsletter or an automatic reply that is listed (it carries a PDF or Word file) goes on like any email, and the AI's "is this a CV?" sorts it out in step 6. HR's own tool for such mail is "Leave out" in step 4.
- The same file or the same person twice is not looked for in this step. It is settled in step 6, after the CV is read.
- Possible real applicants whose file cannot be read are therefore never silently dropped. Since 2026-12-08 this holds for the emails the search lists: an applicant who sends an old `.doc` file, only a link to a CV, or no file is not listed at all and never reaches this step. That was the user's decision in task 22: sending a file the product can read is the applicant's part. Before, "CV sent as a link" was named for this list.
- Every email ID looked at is remembered, with the reason if skipped, so nothing is read twice.

The first two points were added on 2026-12-10 (task 26). Before, the flow did not say what is kept of an email or what happens to one that cannot be fetched. The three points on the check were written the same day (task 27). Before, this step said: "Dropped: no attachment, wrong file type, exact duplicate file from the same sender, auto-replies, newsletters, empty or broken files." The first two can no longer arrive since task 22; the others were decided anew, and the reasons are in [decisions.md](decisions.md).

### Step 6: Two small-model calls per CV
One email per call, several running side by side.

**The first call: is it a CV, and who is the person?** It knows nothing of the job.

- It gets the text of the email's files: at most the first three that have text, each cut at 20,000 characters, with email addresses and phone numbers hidden. It says which file is the CV. The email's own message is not read.
- **Is this a CV?** If not, the email is marked "not a CV", no candidate is made, and the second call never runs for it. HR finds these emails on a "Not a CV" list. Mostly the AI is right (an invoice, a newsletter). When HR sees a real CV among them, "Read it anyway" has that email read once more, with the AI told that a person says it holds a CV: it becomes a candidate, or a duplicate when that applicant is there already.
- **A slim fact sheet.** The same fixed form for every candidate and every company, filled from the CV only. The job description plays no part in it. Boxes are named after kinds of information, not professions: name, city, country, total years of experience, current role, education, skills, a short summary, links, email address and phone. A box the CV says nothing about stays empty: the AI does not guess. The email address and the phone are filled by code, because the AI never sees them. Total years are the number the CV states itself, and counted from the dates of the jobs only when it states none.
- Code checks the answer before it is saved. A name that does not stand in the CV refuses the answer, and the call is tried again; a city, a country or a link that does not stand in the CV is emptied. Every real CV becomes a candidate, a weak one and a strong one alike.
- **The same applicant twice.** Two emails of one job whose CVs hold the same email address are the same applicant. The newest CV wins: the candidate keeps its fact sheet and, later, its scoring, and the older email is marked "duplicate". A person who applies to two jobs is a candidate of each, with the CV sent for that job, and neither touches the other.

**When the AI service cannot be used.** All companies share one account at the AI service, so its trouble is nobody's email's fault, and no email fails for it.

- **It says "slow down"** (too many calls in a minute): every AI call of every company pauses for as long as it asks, and the emails wait in the queue and are read afterwards. HR sees the count stand still for a moment. Only when it stays busy for minutes does the round stop, with a message to start again later.
- **It cannot be used at all** (our key or our credit, which are ours to repair): the round stops at the first refused call, and HR is told that the AI service is not available right now.
- Either way the emails that were not read wait, and HR's next click on the step's button reads them. A stopped round does not start again by itself.

**The second call: the ticks.** It gets the CV's saved text and the job's requirements.

- **Ticks.** One per requirement: **met**, **mentioned only**, **not met** or **unclear**, each with the proof line from the CV.

The "Not a CV" list with "Read it anyway", and the three points on an AI service that cannot be used, were added on 2026-12-15 (task 30); before, a real CV the AI called "not a CV" had no way back, and a "slow down" or a wrong key failed each email after three tries. Two calls since 2026-12-11 (task 29); before, one call returned the CV check, the fact sheet and the ticks. When HR adds a requirement or changes the job description, only the ticks are made again, and a candidate's fact sheet stays as it is. The first call is built; the second is task 32. The reasons are in [decisions.md](decisions.md).

The cleaned CV text is saved too. CV text is always treated as data, never as instructions.

Rules for ticks:
- "Met" needs proof the skill was used in a role or project. A skill that only appears in a list is "mentioned only" and worth half the points.
- Obvious conclusions are allowed (a senior React developer has JavaScript).
- If the CV is silent on something, the tick is "unclear", not "not met". "Not met" means the CV shows the opposite.
- Content outside the job's requirements earns nothing.
- The AI does not see a requirement's kind and gives no points. It gives one of the four answers and the proof line, nothing else.

### Step 7: Code filters, scores and sorts (no AI)
**Who qualifies.** A candidate qualifies when every must-have is present. Present means one of three:
- met: shown in a role or project;
- mentioned only: in a skills list. The card shows a sign, "listed only, check in a call";
- not clear: the CV is silent and the requirement is marked "ask the candidate".

A must-have is missing when the CV shows the opposite, or when the CV is silent and the requirement is marked "count as missing". A candidate with a missing must-have is **dropped**.

**The score.** One rule for all three kinds. Starting values: must-have 3 points, preferred 1.5, nice to have 0.5.

| The tick | Points |
|---|---|
| Met | Full points of the kind |
| Mentioned only, or not clear on an "ask the candidate" requirement | Half |
| Missing | None |

- Qualified candidates are sorted by score, best first. Ties go to the earlier applicant.
- A qualified candidate needs no minimum score. The score only sets the order.
- Code checks that each proof line really appears in the CV text.

**Dropped** means not visible to HR on any screen, except through the one option in step 8. A dropped candidate's record stays in the database until the job is closed, so a change by HR re-sorts for free.

Changed on 2026-11-25. From 2026-11-24 a missed must moved a candidate to a second list and hid nobody; before that, strict mode put such a candidate out and lenient mode allowed one. The reasons are in [decisions.md](decisions.md).

### Step 8: The qualified candidates go to HR
- **The list.** HR sees every qualified candidate, best first. The page shows the first 10 and a "Show more" button shows the rest.
- **The card.** Fact sheet details, every tick with its proof line, and why they ranked there. The full CV is one click away.
- **The line of numbers.** Above the list, for example "Read 50 · 2 qualified · 48 dropped". Numbers only, no names.
- **Strong candidates who were dropped.** Every dropped candidate still gets a score. Those with 60% or more of the highest possible score are offered behind one option ("3 strong candidates were dropped. See why"), each with the reason, such as "Missing must-have: 4 years of software engineering". At most 10% of the CVs read are offered, rounded up and best first: up to 5 for every 50 read. With nobody at 60% the option does not show. Dropped candidates under 60% are shown nowhere.
- **What HR can do.**
  - Move a requirement between must-have, preferred and nice to have. This is how HR makes the filter softer or harder; it changes the result for every candidate, with no AI cost.
  - "Remove" on a qualified candidate: they leave the list and stay out.
  - "Add to list" on an offered dropped candidate: only that person comes in, with a note "Added by HR. Missing: ...".

The product filters: a candidate with a missing must-have is kept from HR. Until 2026-11-25 the rule was "the AI only recommends, it never rejects anyone". The must-haves are HR's own choice, and the option above is where HR can see who was dropped and why.

There is **no second "careful check" with a stronger model** in the first version. See section 7 for the test that decides whether to add it.

## 4. Limits

- **Date range:** only mail from the posting date onward.
- **Round:** 50 CVs per round, oldest first, and one round at a time per job: the next can be started when the one before is over. An email counts as read once the product is finished with it, whatever the result, so five emails that end as two candidates, an invoice, a scan and a duplicate are "Read 5 of 5" (both since 2026-12-10, task 26). Then HR sees the result and is asked: "Read 50 of 340. Read the next 50?" Since 2026-12-15 (task 30) the step's page shows it: a card with the count, a progress bar and the button, and under it a number for each result (candidates, not a CV, duplicates, could not be read, had a problem), each opening its emails. After each further round the list is built from everything read so far, and the candidates of the latest round are clearly marked as new. The list changes only when HR acts. Changed on 2026-11-24 from a round of 200; the reason is in [decisions.md](decisions.md).
- **Job budget:** a hard total per job as a safety net (starting guess 1,000 CVs).
- **List cap:** one mail search lists at most 1,000 emails, the newest ones, and tells HR when more match. Until a job's subject words and date can be edited, the way out is a new job with more exact subject words. Set on 2026-12-08 (task 22); before, the limit had no number and the message said "narrow your subject or date". The reason is in [decisions.md](decisions.md).
- HR always sees how many are still unread.

## 5. While the job is open

**New mail.** Checked daily or when HR opens the job. Each new CV goes through steps 5 to 7. HR is told only if it beats someone on the shortlist.

**HR changes something.** All work is done from saved records. Nothing is fetched from the mailbox again.

| Change | What happens | AI cost |
|---|---|---|
| A requirement's kind (must-have, preferred, nice to have) or its "silent CV" mark | Code decides again who qualifies and re-adds scores, from saved ticks | None |
| Requirement removed | Its tick is dropped, scores re-added | None |
| Sort or filter on a fact sheet box ("prefer Lahore") | Code re-sorts | None |
| Requirement added or reworded in any way (including 5 years to 7) | The small model gives one new tick per candidate from the saved CV text. Other ticks stay. Candidates already clearly out are skipped. | Small |
| Most of the job description rewritten | Close to a full re-run of the ticks, but no re-fetching | About the same as the first run |

The rule behind this table: **the AI gives every tick, the code only adds up and sorts.** A split between number-type and meaning-type requirements was considered and dropped as too complicated for the first version.

**More openings later.** Treated as the same job reopened. Unchanged ticks are kept, only new requirements and new mail are processed.

## 6. What is stored

**While the job is open:** a record for every CV that was read, a candidate of that job, holding the fact sheet, ticks, score and a link to the email, whose time is the date applied. The CV's text is kept once, with the email's files. Plus the light list of all email IDs looked at. Since 2026-12-10 (task 26) also, for every email that was fetched, the text of its PDF and Word files. No file is ever stored, and no email's own message.

**When HR closes the job:**
- Reading stops.
- **Kept:** candidates above the bar, with fact sheet, ticks, CV text and HR's notes. These are the saved candidates HR can bring into a future job in step 3. Since 2026-11-25 the bar is: qualified, or added by HR. Candidates HR removed by hand, and dropped ones that were offered and not added, are still to be decided when closing is built.
- **Deleted:** everyone below the bar, which includes the dropped candidates.
- **Also kept:** the email ID list, in case the job is reopened.
- Kept data has a keep-until date (starting guess 12 months) and can be deleted on a candidate's request.

A candidate belongs to one job, and so do its fact sheet and its ticks. A person who applies to two jobs is a candidate of each, with the CV sent for that job. Changed on 2026-12-11 (task 29); before, one fact sheet belonged to one person across jobs.

## 7. Not decided yet

**Set aside by the user**
- Whether short, concise CVs should be favoured over long ones. Ideas raised: recent experience counts more, and conciseness as an optional tie-breaker.

**Open for a later task**
- Whether the AI may also use a cover letter, or the email's own message, for a requirement the CV is silent on. The first call gets a cover letter's text already and fills the fact sheet from the CV only. To be decided with the ticks (task 32).

**To tune on real data**
- The round of 50, the job budget, the point values, the score bar for keeping candidates, the keep-until period.
- AI cost. "Cents per job for 200 CVs" was a rough unmeasured estimate.

**To test before deciding**
- **Is a stronger-model check needed?** Run about 50 real CVs through a small and a stronger model and compare the top lists. If they mostly agree, it is never needed.

**To check with the first pilot mailbox**
- Whether a manually set up Gmail connection stays valid long term. It may differ between Google Workspace and personal Gmail accounts.

**Later upgrades, not in the first version**
- AI sorting of emails by subject, file name and message preview, if too many real applicants land in the "did not match" list.
- Company-defined extra fact sheet boxes (Scout already has admin-defined fields).
- A "Connect Gmail" button and public sign-up. This needs Google's security review for reading mail.
- Rules on AI in hiring differ by country and need checking before a wider launch.

## 8. Facts about mailsift, checked in its code

These were verified on 2026-11-12 and matter for the technical session.

- **Search returns light details without fetching bodies:** subject, sender, date, a short message preview, and each attachment's file name, type and size. This supports step 4. (`src/providers/types.ts`, `SearchResultItem`)
- **Subject filter means "all these words appear in the subject".** There is no built-in "any of these phrases" for subjects. Several alternative subject phrases need separate searches or the raw query option. (`src/providers/gmail/query-builder.ts`) Since 2026-12-08 there is one: the filter `subject_any`, added to mailsift for task 22.
- **Supported attachment types:** pdf, docx, txt, md, csv, html. **Old-style `.doc` Word files are not supported.** Scanned PDFs come back with the skip reason `NO_TEXT_LAYER`, which feeds the "could not read" list.
- **`collect_mail`** fetches matching emails as clean documents, supports oldest-first order, and returns a bookmark (`next_after_message_id`) to continue from.
- **Default limits** (`src/config.ts`): 200 messages per collect call, 100 per search page (we ask for 50 since task 26, to stay under Gmail's limit), 2,000 IDs walked for oldest-first, 365 day date range, 10 MB per attachment, 100,000 characters per attachment.
- **Over HTTP** each request carries a server key and a short-lived mailbox token. mailsift stores nothing, so the new product must hold the long-lived mailbox secret (encrypted) and create the short-lived token itself.
- mailsift refuses any token that allows more than reading.
- Its own open items: the bookmark feature awaits a manual check, the Docker image has never been built, and it is not published to npm.

## 9. Scout pieces in InstantBot worth looking at

Taken from `docs/project.md` section 6. The code itself was not read in this session, so fit is unconfirmed.

- Brief split into requirements: `packages/platform-core/src/matching/brief-split.ts`
- Per-requirement check: `packages/platform-core/src/matching/requirement-check.ts`
- Field extraction per document (close to the fact sheet): `packages/platform-core/src/matching/field-extraction.ts` and `services/ingestion-worker/src/pipeline/extract-fields-step.ts`
- Match flow: `services/platform-api/src/services/match.service.ts`
- Encrypted credential storage, used for WhatsApp: `packages/platform-core/src/channels/`
- Company separation, sign-in and the background worker come from the InstantBot base.

Scout's search and ranking engine (chunks, embeddings, reranking) is likely **not needed** for this flow, because every CV is read in full and scored by ticks. The technical session should confirm that before copying it.

## 10. For the next session

Decide the tools, technologies and architecture for the flow above. Questions to settle:

1. Which InstantBot and Scout pieces to copy, and which to leave.
2. How the backend talks to mailsift, and where mailsift runs.
3. Which small model to use for step 6, and how to force the fixed output form.
4. How the agent in the chat panel is built and which workflow steps it may trigger.
5. The database tables for jobs, requirements, candidates, fact sheets, ticks and email IDs.
6. How rounds, daily checks and re-ticking run in the background.
7. How to handle `.doc` files and the multiple-subject-phrase gap in mailsift.

## 11. How to check the flow works

Once a first version exists, test with one real pilot mailbox:

1. Create a job with subject words. Confirm the grouped subject list and counts match what is in the mailbox.
2. Confirm junk with attachments (an invoice PDF) is never shown as a candidate.
3. Run a round. Check each tick's proof line against the real CV for 20 candidates.
4. Have HR pick their own top 5 from the same CVs and compare with the product's top 5.
5. Change a requirement, move one from must-have to preferred, and remove a requirement. Confirm no email is fetched again and only the added requirement triggers AI calls.
6. Send a new test application. Confirm the daily check picks it up once and only once.
7. Close the job. Confirm below-bar candidates are deleted and above-bar ones appear as saved candidates for a new job.
8. Record the real AI cost per 200 CVs.
