// Lists five emails from the test mailbox, through the product's own mailsift
// client (packages/core/src/mailbox).
// Run from the repo root: npm run mailbox:check
//
// A development tool for our own machine only. It proves the whole chain:
// our Google settings -> a one-hour pass -> mailsift over HTTP -> Gmail.
//
// The emails are shown with plain prints: showing subjects and senders is its
// purpose, and those must never go through the logger. The lines the client
// itself logs are shown too, so it can be seen that they hold IDs only.

import { randomUUID } from "node:crypto";
import { createLogger, createMailsiftClient, MailboxError } from "@siftmerit/core";
import { loadCheckSettings, type CheckSettings } from "./mailbox-settings.js";

const HOW_MANY = 5;
// mailsift refuses a search with no filter and allows at most 365 days.
const SEARCH_DAYS = 360;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// The client keeps one pass per company. The test mailbox belongs to no
// company until mailboxes are stored per company, so this ID stands in.
const NO_COMPANY = "00000000-0000-0000-0000-000000000000";

/** What to do about a failed check, in plain words. */
function explain(error: MailboxError, settings: CheckSettings): string {
  if (error.code === "reconnect_needed") {
    return "The mailbox secret has ended or was removed. Run `npm run mailbox:connect` again and put the new line in .env.";
  }
  if (error.code === "setup_wrong" && error.source === "google") {
    return "Google does not accept the client ID or client secret. Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.";
  }
  if (error.code === "setup_wrong") {
    return "mailsift refused the server key. MAILSIFT_SERVER_KEY in .env must be one of MCP_SERVER_KEYS in mailsift's .env file.";
  }
  if (error.code === "unreachable" && error.source === "google") {
    return "Could not reach Google. Check the internet connection and try again.";
  }
  if (error.code === "unreachable") {
    return `mailsift is not running or did not answer at ${settings.MAILSIFT_URL}. Start it in its own terminal, from the mailsift folder: npm run dev:env -- --http`;
  }
  return `Reading the mailbox ended with "${error.code}" (${error.source}).`;
}

async function main(): Promise<void> {
  const settings = loadCheckSettings();

  // The client asks for the secret only when it needs a new pass. Counting
  // the asks shows that the second question used the pass of the first.
  let secretAsked = 0;
  const client = createMailsiftClient({
    env: settings,
    getSecret: async () => {
      secretAsked += 1;
      return settings.DEV_MAILBOX_REFRESH_TOKEN;
    },
    logger: createLogger({ service: "mailbox-check", level: settings.LOG_LEVEL, style: "readable" }),
  });
  const context = { tenantId: NO_COMPANY, traceId: randomUUID() };

  try {
    const profile = await client.getProfile(context);
    console.log(`\nMailbox: ${profile.email_address} (read only: yes)`);

    const after = new Date(Date.now() - SEARCH_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
    const page = await client.searchMail(context, { after, page_size: HOW_MANY });

    console.log(`\nNewest emails since ${after}:\n`);
    page.items.forEach((email, index) => {
      console.log(`${index + 1}. ${email.date.slice(0, 10)} | ${email.from} | ${email.subject}`);
    });
    if (page.items.length < HOW_MANY) {
      console.log(`\nOnly ${page.items.length} found in the last ${SEARCH_DAYS} days.`);
    }
  } catch (error) {
    if (error instanceof MailboxError) throw new Error(explain(error, settings));
    throw error;
  }

  console.log(`\nThe secret was asked for ${secretAsked} time${secretAsked === 1 ? "" : "s"} for 2 questions.`);
  console.log("The chain works: Google settings -> one-hour pass -> mailsift -> Gmail.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
