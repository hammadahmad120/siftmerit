"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useMe } from "@/components/me-context";
import {
  apiFailureMessage,
  checkMailbox,
  disconnectMailbox,
  getMailbox,
  startMailboxConnect,
  type Mailbox,
} from "@/lib/api";
import { rememberConnectStart } from "@/lib/mailbox-connect";
import { BUTTON_CLASSES, DANGER_OUTLINE_BUTTON_CLASSES } from "@/lib/styles";

/**
 * The mailbox section of Settings, in two columns. Left, always the same:
 * what Siftmerit does with the mailbox, said before the access is asked for.
 * Right: where the company's mailbox stands, and the buttons that fit.
 *
 * Every user of the company sees the same and may connect, reconnect and
 * disconnect. The company is never sent: the API finds it from the sign-in
 * token.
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

/**
 * How the live test of the connection stands. It runs by itself each time
 * the page opens; there is no button for it.
 *
 * - `checking`: the answer is on its way.
 * - `working`: mailsift read the mailbox just now. Shown as a green "Connected".
 * - `unknown`: the test could not be run (Google, mailsift or our API could
 *   not be reached). That says nothing about the mailbox. Shown in amber.
 */
type LiveTest = "checking" | "working" | "unknown";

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
  const [liveTest, setLiveTest] = useState<LiveTest>("checking");

  // Two steps, each time the page appears. First what is saved, which is
  // quick and is shown at once. Then the live test, which asks Google and
  // mailsift and takes a moment; its answer corrects what is shown.
  useEffect(() => {
    // If the page is left before an answer arrives, the answer is dropped.
    let left = false;

    async function load() {
      let saved: Mailbox | null;
      try {
        saved = (await getMailbox()).mailbox;
      } catch (error) {
        if (!left) setLoadProblem(apiFailureMessage(error));
        return;
      }
      if (left) return;
      setMailbox(saved);
      setLoadProblem(null);
      if (!saved) return;

      try {
        const answer = await checkMailbox();
        if (left) return;
        if (answer.status === null) {
          // Somebody disconnected it in the meantime.
          setMailbox(null);
          return;
        }
        const { status, accessEndedAt } = answer;
        setMailbox((shown) => (shown ? { ...shown, status, accessEndedAt } : shown));
        setLiveTest(answer.check === "working" ? "working" : "unknown");
      } catch {
        // The test itself could not be asked for. What is saved stays shown.
        if (!left) setLiveTest("unknown");
      }
    }

    void load();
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
        <StateLabel tone="red">Access ended</StateLabel>
        <p role="alert" className="mt-2 font-medium text-red-700">
          Access to this mailbox has ended
        </p>
        <p className="mt-1 font-medium break-all">{mailbox.emailAddress}</p>
        <p className="mt-2 text-sm text-brand-light-navy">
          Google no longer lets Siftmerit read it
          {mailbox.accessEndedAt
            ? `, found on ${new Date(mailbox.accessEndedAt).toLocaleDateString()}`
            : ""}
          . This happens when the mailbox&apos;s password was changed or the access was removed at
          Google. Sign in to the same mailbox again to go on.
        </p>
        <ConnectButton label="Reconnect" tenantId={tenantId} />
        <DisconnectButton mailbox={mailbox} onDisconnected={() => setMailbox(null)} />
      </>
    );
  }

  return (
    <>
      <LiveTestLabel liveTest={liveTest} />
      <p className="mt-2 font-medium break-all">{mailbox.emailAddress}</p>
      <p className="mt-2 text-sm text-brand-light-navy">
        Connected
        {mailbox.connectedByEmail ? ` by ${mailbox.connectedByEmail}` : ""} on{" "}
        {new Date(mailbox.connectedAt).toLocaleDateString()}
      </p>
      {liveTest === "unknown" ? (
        <p className="mt-2 text-sm text-brand-light-navy">
          The connection could not be checked right now. Nothing is wrong with your mailbox; open
          this page again in a moment.
        </p>
      ) : null}
      <DisconnectButton mailbox={mailbox} onDisconnected={() => setMailbox(null)} />
    </>
  );
}

/** The colours of a state label. The meaning of each is in `globals.css`. */
const LABEL_TONES = {
  green: "border-green-600/30 bg-green-50 text-green-800",
  amber: "border-amber-600/30 bg-amber-50 text-amber-800",
  red: "border-red-600/30 bg-red-50 text-red-700",
  // Nothing is known yet: the page's own navy.
  plain: "border-brand-navy/30 bg-white text-brand-light-navy",
} as const;

const DOT_TONES = {
  green: "bg-green-600",
  amber: "bg-amber-500",
  red: "bg-red-600",
  plain: "bg-brand-light-navy/50",
} as const;

/**
 * The small label that says how the mailbox stands, with a dot of the same
 * colour. The colour never stands alone: the words say the same.
 */
function StateLabel({ tone, children }: { tone: keyof typeof LABEL_TONES; children: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${LABEL_TONES[tone]}`}
    >
      <span aria-hidden="true" className={`size-1.5 rounded-full ${DOT_TONES[tone]}`} />
      {children}
    </span>
  );
}

/** The label above a connected mailbox's address, as the live test stands. */
function LiveTestLabel({ liveTest }: { liveTest: LiveTest }) {
  return (
    // "polite": a screen reader says the new word when the test has finished.
    <span aria-live="polite">
      {liveTest === "checking" ? <StateLabel tone="plain">Checking...</StateLabel> : null}
      {liveTest === "working" ? <StateLabel tone="green">Connected</StateLabel> : null}
      {liveTest === "unknown" ? <StateLabel tone="amber">Not checked</StateLabel> : null}
    </span>
  );
}

/**
 * The button that starts a connection: it asks the API for the Google link,
 * remembers the check value that is in the link, and sends the browser to
 * Google. HR comes back on the return page (`mailbox-return.tsx`).
 *
 * "Reconnect" is the same button. The API puts the connected address into
 * the link as a hint, and accepts the answer only for that same address.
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

/**
 * "Disconnect", with the popup that asks first. While the answer "yes" is
 * carried out the popup's buttons are switched off, so a second click does
 * nothing. A second call that arrives all the same (another tab, another
 * user) ends like the first: the API answers "no mailbox is connected".
 */
function DisconnectButton(props: { mailbox: Mailbox; onDisconnected: () => void }) {
  const { mailbox, onDisconnected } = props;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function disconnect() {
    setBusy(true);
    setProblem(null);
    try {
      await disconnectMailbox();
      setAsking(false);
      onDisconnected();
    } catch (error) {
      setProblem(apiFailureMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => {
          setProblem(null);
          setAsking(true);
        }}
        className={`px-4 py-2 ${DANGER_OUTLINE_BUTTON_CLASSES}`}
      >
        Disconnect
      </button>

      <ConfirmDialog
        open={asking}
        title="Disconnect the mailbox?"
        confirmLabel="Disconnect"
        busyLabel="Disconnecting..."
        busy={busy}
        problem={problem}
        danger
        onConfirm={() => void disconnect()}
        onCancel={() => setAsking(false)}
      >
        <p>
          Siftmerit will no longer read <span className="font-medium break-all">{mailbox.emailAddress}</span>
          . Its access is removed at Google too.
        </p>
        <p>You can connect a mailbox again at any time.</p>
      </ConfirmDialog>
    </div>
  );
}
