# Idea: an application form as a second way in

Written on 2026-12-16, from a discussion between the user and Claude.

**This is an idea, not a decision.** It is not in the task list, not in `docs/decisions.md` and not in the plan. The user wants to discuss it with their manager first. Nothing of it will be built soon.

## The idea in short

Today Siftmerit finds applications in the company's mailbox. HR creates a job, the product searches the mailbox for emails with a CV, reads each CV with AI and makes a candidate.

The idea adds a second way for applications to come in:

1. HR creates a job with its job description, as today.
2. HR gets a public link for that job and shares it, for example on LinkedIn.
3. Anyone who opens the link sees an application form and uploads a CV.
4. The form fills itself from the CV. The applicant corrects what is wrong, answers HR's questions and submits.
5. From there the same AI workflow runs as for an email: the CV is checked against the job's requirements (must-have, preferred, nice to have), and the applicant appears in the same ranked candidates list.

Other hiring products take applications this way. Ashby, which the user looked at on the same day, is one example.

## Why it is worth considering

- **The messy steps of mail go away.** No subject search, no junk to leave out, no guessing which email is an application. Everyone who fills the form is an applicant for that job.
- **It does not depend on Google.** Reading a company's Gmail needs Google's approval of our project, and it is not yet known whether we get it. A form needs nothing from Google, and it also works for a company that does not use Gmail.
- **Contact details come from the applicant.** Today code picks the email address and the phone number out of the CV's text. A typed and confirmed address is more reliable, and it makes "the same person applied twice" a simple rule.
- **A problem with the file can be fixed on the spot.** In the mailbox a scanned CV ends as "could not be read" and nobody can repair it. On a form the applicant is told at once and uploads another file.
- **HR's questions can cover what a CV does not say.** For example a work permit or a notice period.

## What the form holds

The view the user and Claude reached in the discussion:

- **Contact fields:** name, email, phone, address, LinkedIn, portfolio and a cover letter.
- **HR's own questions for a job.** The user wants HR to be able to add them. How they work is not thought through yet.
- **Nothing a candidate is ranked on.** Years of experience, skills and education are not on the form. They stay as the CV says them.

The reason for the last point: the product shows a proof line from the CV for every tick. If an applicant could change "6 years" to "10" in a form box, HR would rank on a number that no line of the CV proves.

## How the auto-fill would work

The product already makes an AI call per CV that fills a "fact sheet" (name, city, country, links and more). The auto-fill is that same call, made when the file is uploaded and not after the submit. Its result is kept with the upload and becomes the candidate at the submit, so a CV still costs one call, about $0.0003.

Claude first advised against the auto-fill, because anyone with the link could cause AI calls. That did not hold: 5,000 fake uploads would cost about $1.50, and the form needs protection against bots in any case.

## What is reused and what is new

**Reused:** everything from "we have the CV's text" on. That is the hiding of contact details before an AI call, the fact sheet, the check against the requirements, the score and the candidates list.

**New, and more than a form:**

- **Reading the file ourselves.** Today the mail service turns a PDF or Word file into text, and no file is kept. With an upload we store the file and make the text ourselves.
- **The product's first public pages.** Today every request comes from a signed-in user, and the company is taken from that user. Here it comes from the job's link, so the form needs protection against bots and a limit on requests.
- **A second source for a candidate.** Today a candidate hangs on an email, and the progress of the reading is kept there.
- **A notice to the applicant.** We would collect personal data directly, so the form must say that AI reads the CV.
- **A small form builder,** for HR's own questions.

## Open questions

- Is this a direction the product should take at all? (For the manager.)
- Does a job take applications from the mailbox, from the form, or from both?
- HR's own questions: which kinds of answer, where the answers are shown, and whether an answer may count as proof for a requirement.
- The address: the fact sheet holds only city and country today.
- The cover letter: typed or uploaded, and whether the AI may read it when it checks the requirements.
- Where the uploaded files are kept, and for how long.
- When it would be built. Claude's advice: not before the ranked candidates list exists, because a second way in adds nothing to a product that cannot rank yet.
