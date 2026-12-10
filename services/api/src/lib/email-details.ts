import { senderAddress, senderName } from "@siftmerit/core";

// What a row shows of one email, wherever a list of emails is shown: the
// job's email list, and the "could not be read" list of the CV reading
// step. Written once, so an email looks the same in both.

/** What a row shows of one email, beside its subject and its time. */
export type EmailDetailsView = {
  /** The sender's name, or the address when there is no name. */
  senderName: string;
  /** The sender's address, or null when the name is all there is, or the address is the name. */
  senderAddress: string | null;
  /** The names of the email's PDF and Word files. */
  fileNames: string[];
  /** Opens the email in Gmail, in the mailbox the job's list came from. Null when it cannot be made. */
  link: string | null;
};

/**
 * The address that opens one email in Gmail, or null when it cannot be made.
 *
 * `authuser` names the mailbox, so the email opens in the right account also
 * when HR's browser is signed in to several Google accounts. `#all` looks in
 * every folder. HR must be signed in to that mailbox in the browser; our own
 * access to the mailbox plays no part in it.
 *
 * Nothing is stored for it: it is put together from the mailbox the job's
 * list came from and the email's ID.
 */
export function gmailLink(mailboxAddress: string | null, messageId: string): string | null {
  // Gmail's IDs are letters and digits. Anything else is not put into an address.
  if (mailboxAddress === null || !/^[A-Za-z0-9_-]+$/.test(messageId)) return null;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailboxAddress)}#all/${messageId}`;
}

/** What a row shows of one email, from the sender, the files and the ID as they are saved. */
export function toEmailDetails(
  mailboxAddress: string | null,
  email: { sender: string; messageId: string; fileNames: string[] },
): EmailDetailsView {
  const name = senderName(email.sender);
  const address = senderAddress(email.sender);
  return {
    // No name: the address stands in its place, and is not shown a second time.
    senderName: name ?? address ?? email.sender.replace(/[<>]/g, "").trim(),
    senderAddress: name === null ? null : address,
    fileNames: email.fileNames,
    link: gmailLink(mailboxAddress, email.messageId),
  };
}
