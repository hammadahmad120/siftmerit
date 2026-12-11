// Shows what masking does to the saved CV texts of a job. Run from the repo
// root:
//
//   npm run masking:show -- --company test-acme --job <the job's ID>
//   npm run masking:show -- --company test-acme --job <the job's ID> --file 7
//
// A development tool. It reads the saved text of a job's files, runs the
// masking code on it and prints the result. It only reads: no AI call, no
// cost, and nothing is changed in the database.
//
// Without --file it lists the job's files, each with a number and with what
// masking hides in it. With --file it shows one of them: every line that
// masking changed, as it was and as the AI model would get it, and the lines
// with a long number that stayed, which are the dates.
//
// The job's ID is the last part of the job page's address: /jobs/<ID>.
//
// It prints CV text, so it uses plain prints to the terminal and never the
// logger: nothing of it reaches a log.

import { parseArgs } from "node:util";
import {
  createSecretClient,
  databaseEnvShape,
  DatabaseError,
  JobEmailRepository,
  JobRepository,
  loadSettings,
  MASK_EMAIL,
  MASK_NUMBER,
  maskText,
  sharedEnvSchema,
  type JobEmailFileTextRow,
} from "@siftmerit/core";
import { z } from "zod";
import { TenantRepository } from "../repositories/tenant.repository.js";

const USAGE = `Usage:
  npm run masking:show -- --company <short name> --job <job ID> [--file <number>]

  --company  the short name of the company the job belongs to.
  --job      the job's ID: the last part of the job page's address.
  --file     the number of one file from the list, to see its lines.`;

// This script's own settings: the database only.
const settingsSchema = sharedEnvSchema.extend({ ...databaseEnvShape });

const PAGE = 50;

/** A line still holds a long number after masking: eight digits or more, as a range of years has. */
const LONG_NUMBER = /\d(?:[ ().\/\-‐-―]{0,3}\d){7,}/;

const count = (text: string, word: string): number => text.split(word).length - 1;

/** "1 email, 2 numbers hidden", or "nothing to hide". */
function hiddenWords(original: string, masked: string): string {
  const emails = count(masked, MASK_EMAIL) - count(original, MASK_EMAIL);
  const numbers = count(masked, MASK_NUMBER) - count(original, MASK_NUMBER);
  if (emails === 0 && numbers === 0) return "nothing to hide";
  return `${emails} ${emails === 1 ? "email" : "emails"}, ${numbers} ${numbers === 1 ? "number" : "numbers"} hidden`;
}

function showList(files: JobEmailFileTextRow[]): void {
  console.log(`${files.length} saved ${files.length === 1 ? "file has" : "files have"} text.\n`);
  files.forEach((file, index) => {
    const masked = maskText(file.text).text;
    console.log(`${String(index + 1).padStart(4)}  ${file.file_name.padEnd(40)}  ${hiddenWords(file.text, masked)}`);
  });
  console.log("\nTo see one file's lines, add: --file <number>");
}

function showFile(file: JobEmailFileTextRow, number: number): void {
  const result = maskText(file.text);
  // Masking never joins or splits a line, so the lines stand side by side.
  const before = file.text.split("\n");
  const after = result.text.split("\n");

  console.log(`File ${number}: ${file.file_name}`);
  console.log(`${hiddenWords(file.text, result.text)}, ${before.length} lines.\n`);

  console.log("Lines that masking changed:");
  let changed = 0;
  before.forEach((line, index) => {
    if (line === after[index]) return;
    changed += 1;
    console.log(`  was:  ${line.trim()}`);
    console.log(`  now:  ${(after[index] ?? "").trim()}\n`);
  });
  if (changed === 0) console.log("  (none)\n");

  console.log("Lines with a long number that stayed as they are:");
  const stayed = after.filter((line) => LONG_NUMBER.test(line));
  for (const line of stayed) console.log(`  ${line.trim()}`);
  if (stayed.length === 0) console.log("  (none)");

  console.log(`\nGiven back for the candidate's card:`);
  console.log(`  emails: ${result.emails.join(", ") || "(none)"}`);
  console.log(`  phones: ${result.phones.join(", ") || "(none)"}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      company: { type: "string" },
      job: { type: "string" },
      file: { type: "string" },
    },
  });
  if (!values.company || !values.job) {
    console.error(USAGE);
    process.exit(1);
  }
  // Text that is no ID is refused here: Postgres would answer it with an error.
  if (!z.uuid().safeParse(values.job).success) {
    console.error(`"${values.job}" is not a job ID.`);
    process.exit(1);
  }
  const fileNumber = values.file === undefined ? null : Number(values.file);
  if (fileNumber !== null && (!Number.isInteger(fileNumber) || fileNumber < 1)) {
    console.error(`"${values.file}" is not a file's number. Use a number from the list.`);
    process.exit(1);
  }

  const env = loadSettings("masking:show", settingsSchema);
  const db = createSecretClient(env);

  const tenant = await new TenantRepository(db).findBySlug(values.company);
  if (!tenant) {
    console.error(`No company has the short name "${values.company}".`);
    process.exit(1);
  }
  const job = await new JobRepository(db).findById(tenant.id, values.job);
  if (!job) {
    console.error(`${tenant.name} has no job with this ID.`);
    process.exit(1);
  }

  const jobEmails = new JobEmailRepository(db);
  console.log(`${tenant.name}, job "${job.title}"\n`);

  if (fileNumber !== null) {
    const [file] = await jobEmails.listFileTexts(tenant.id, job.id, fileNumber - 1, 1);
    if (!file) {
      console.error(`The job has no file with the number ${fileNumber}. Run it without --file to see the list.`);
      process.exit(1);
    }
    showFile(file, fileNumber);
    return;
  }

  const files: JobEmailFileTextRow[] = [];
  for (;;) {
    const page = await jobEmails.listFileTexts(tenant.id, job.id, files.length, PAGE);
    files.push(...page);
    if (page.length < PAGE) break;
  }
  if (files.length === 0) {
    console.log('No file with text is saved for this job yet. Run "Start reading" on its CV reading step first.');
    return;
  }
  showList(files);
}

main().catch((error: unknown) => {
  // Reached for a bad command line, a bad setting or a database error.
  console.error(error instanceof Error ? error.message : error);
  if (error instanceof DatabaseError && process.env.NODE_ENV !== "production") {
    console.error(`Database said: ${error.rawMessage}`);
  }
  process.exit(1);
});
