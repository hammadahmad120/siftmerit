"use client";

import { useEffect, useState } from "react";
import { useMe } from "@/components/me-context";
import { apiFailureMessage, getMailbox, startMailboxConnect, type Mailbox } from "@/lib/api";
import { rememberConnectStart } from "@/lib/mailbox-connect";
import { BUTTON_CLASSES } from "@/lib/styles";

/**
 * The mailbox section of Settings, in two columns. Left, always the same:
 * what Siftmerit does with the mailbox, said before the access is asked for.
 * Right: where the company's mailbox stands, and the button that fits.
 *
 * Every user of the company sees the same and may connect the mailbox. The
 * company is never sent: the API finds it from the sign-in token.
 */
export function MailboxSettings() {
  return (
    <section
      aria-labelledby="mailbox-heading"
      className="mt-6 overflow-hidden rounded-xl border border-brand-navy/15 bg-white md:grid md:grid-cols-[3fr_2fr]"
    >
      <div className="p-6">
        <MailboxPromises />
      </div>
      {/* The line between the two is on top on a phone and on the left on a laptop. */}
      <div className="border-t border-brand-navy/10 p-6 md:border-t-0 md:border-l">
        <MailboxState />
      </div>
    </section>
  );
}

/** The left column. It does not change with the state. */
function MailboxPromises() {
  return (
    <>
      <h2 id="mailbox-heading" className="text-lg font-semibold">
        Your hiring mailbox
      </h2>
      <p className="mt-1 text-sm text-brand-light-navy">
        Siftmerit finds the applications for your jobs in one mailbox of your company.
      </p>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-sm">
        <li>
          <span className="font-medium">Read only.</span> Siftmerit can never send, change or
          delete mail.
        </li>
        <li>Only emails that match a job&apos;s subject words are fetched.</li>
        <li>You can disconnect at any time.</li>
      </ul>
      <p className="mt-4 text-sm text-brand-light-navy">
        Tip: use an address that is only for hiring, such as careers@yourcompany.com. Google
        gives access to a whole mailbox, never to a part of it.
      </p>
    </>
  );
}

/** The right column: loading, no mailbox, connected, or access ended. */
function MailboxState() {
  // The signed-in company. It is remembered with the check value when HR
  // leaves for Google, and compared when HR comes back.
  const { company } = useMe();
  const tenantId = company.kind === "ok" ? company.me.tenant.id : null;

  // `undefined` until the first answer has arrived; `null` when the company
  // has no mailbox.
  const [mailbox, setMailbox] = useState<Mailbox | null | undefined>(undefined);
  const [loadProblem, setLoadProblem] = useState<string | null>(null);

  // Asked each time the page appears, so a mailbox that was just connected shows.
  useEffect(() => {
    // If the page is left before the answer arrives, the answer is dropped.
    let left = false;

    getMailbox()
      .then((answer) => {
        if (left) return;
        setMailbox(answer.mailbox);
        setLoadProblem(null);
      })
      .catch((error: unknown) => {
        if (!left) setLoadProblem(apiFailureMessage(error));
      });

    return () => {
      left = true;
    };
  }, []);

  if (loadProblem) return <p className="text-sm text-red-700">{loadProblem}</p>;
  if (mailbox === undefined) return <p className="text-sm text-brand-light-navy">Loading...</p>;

  if (mailbox === null) {
    return (
      <>
        <p className="font-medium">No mailbox connected</p>
        <ConnectButton label="Connect mailbox" tenantId={tenantId} />
        <p className="mt-3 text-sm text-brand-light-navy">
          You sign in to the mailbox at Google and click Allow. Then you are back here.
        </p>
      </>
    );
  }

  if (mailbox.status === "reconnect_needed") {
    return (
      <>
        <p role="alert" className="font-medium text-red-700">
          Access to this mailbox has ended
        </p>
        <p className="mt-1 font-medium break-all">{mailbox.emailAddress}</p>
        <p className="mt-2 text-sm text-brand-light-navy">
          Google no longer lets Siftmerit read it
          {mailbox.accessEndedAt
            ? `, found on ${new Date(mailbox.accessEndedAt).toLocaleDateString()}`
            : ""}
          . This happens when the mailbox&apos;s password was changed or the access was removed at
          Google.
        </p>
      </>
    );
  }

  return (
    <>
      <span className="inline-block rounded-full border border-brand-navy/30 px-2.5 py-0.5 text-xs font-medium text-brand-light-navy">
        Connected
      </span>
      <p className="mt-2 font-medium break-all">{mailbox.emailAddress}</p>
      <p className="mt-2 text-sm text-brand-light-navy">
        Connected
        {mailbox.connectedByEmail ? ` by ${mailbox.connectedByEmail}` : ""} on{" "}
        {new Date(mailbox.connectedAt).toLocaleDateString()}
      </p>
    </>
  );
}

/**
 * The button that starts a connection: it asks the API for the Google link,
 * remembers the check value that is in the link, and sends the browser to
 * Google. HR comes back on the return page (`mailbox-return.tsx`).
 */
function ConnectButton({ label, tenantId }: { label: string; tenantId: string | null }) {
  // True from the click until the browser has left for Google.
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function connect() {
    if (!tenantId) return;
    setLeaving(true);
    setProblem(null);

    let link: { url: string; state: string };
    try {
      link = await startMailboxConnect();
    } catch (error) {
      setProblem(apiFailureMessage(error));
      setLeaving(false);
      return;
    }

    try {
      rememberConnectStart(link.state, tenantId);
    } catch {
      // Without the remembered value the return page would refuse the answer.
      setProblem("This browser does not let the page keep data. Allow it for this site and try again.");
      setLeaving(false);
      return;
    }

    window.location.assign(link.url);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void connect()}
        disabled={leaving || !tenantId}
        className={`mt-4 px-4 py-2 ${BUTTON_CLASSES}`}
      >
        {leaving ? "Opening Google..." : label}
      </button>
      {problem ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {problem}
        </p>
      ) : null}
    </>
  );
}
