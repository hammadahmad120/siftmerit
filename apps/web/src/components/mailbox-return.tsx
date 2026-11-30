"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useMe } from "@/components/me-context";
import { apiFailureMessage, finishMailboxConnect } from "@/lib/api";
import { checkConnectReturn, type ConnectReturnProblem } from "@/lib/mailbox-connect";
import { LINK_BUTTON_CLASSES } from "@/lib/styles";

/** How the return ended: the mailbox is connected, or the sentence that says why not. */
type Outcome = { kind: "connected" } | { kind: "problem"; message: string };

/** Why an answer was not accepted, in words for HR. */
const RETURN_PROBLEMS: Record<ConnectReturnProblem, string> = {
  not_started: "This sign-in was already used, or it was not started in this browser.",
  too_old: "The sign-in at Google took longer than ten minutes.",
  not_ours: "This answer does not belong to the sign-in that was started here.",
  other_company: "Another company was signed in when this sign-in was started.",
};

/**
 * Works out one return. In this order:
 *
 *   1. The check value. An answer this browser did not ask for stops here,
 *      before anything is sent to the API (see `lib/mailbox-connect.ts`).
 *   2. What Google says: HR may have clicked "Cancel" there.
 *   3. The one-time code goes to the API as a normal signed-in call. The API
 *      swaps it for the mailbox secret, tries it and saves it. The secret
 *      itself never comes to the browser.
 */
async function settle(
  code: string | null,
  state: string | null,
  googleError: string | null,
  tenantId: string,
): Promise<Outcome> {
  let refused: ConnectReturnProblem | null;
  try {
    refused = checkConnectReturn(state, tenantId);
  } catch {
    // The browser does not let the page read its own storage.
    refused = "not_started";
  }
  if (refused) return { kind: "problem", message: RETURN_PROBLEMS[refused] };

  if (googleError === "access_denied") {
    return { kind: "problem", message: "Allow was not clicked at Google." };
  }
  if (googleError || !code) {
    return { kind: "problem", message: "Google did not complete the sign-in." };
  }

  try {
    await finishMailboxConnect(code);
    return { kind: "connected" };
  } catch (error) {
    return { kind: "problem", message: apiFailureMessage(error) };
  }
}

// One return is worked out once. In development React runs the code below
// twice on purpose, to find mistakes; a second run must not send Google's
// code again (it works once) and must not find the check value already taken.
// So the work is kept here under the return's own address, and a second run
// waits for the same result.
const settled = new Map<string, Promise<Outcome>>();

/** What is shown while the return is worked out. */
export function MailboxReturnWaiting() {
  return <p className="text-sm text-brand-light-navy">Connecting your mailbox...</p>;
}

/**
 * The part of the return page that does the work: it reads what Google put
 * into the address, finishes the connection and goes on to Settings. When it
 * cannot finish, it says why and offers the way back.
 */
export function MailboxReturn() {
  const router = useRouter();
  const params = useSearchParams();
  const code = params.get("code");
  const state = params.get("state");
  const googleError = params.get("error");

  // The company that is signed in now. It is compared with the company that
  // started the connection.
  const { company } = useMe();
  const tenantId = company.kind === "ok" ? company.me.tenant.id : null;

  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) return;

    const key = JSON.stringify([code, state, googleError, tenantId]);
    let work = settled.get(key);
    if (!work) {
      work = settle(code, state, googleError, tenantId);
      settled.set(key, work);
    }

    // If the page is left before the result arrives, the result is dropped.
    let left = false;
    void work.then((outcome) => {
      if (left) return;
      // `replace`: this address, with a used code in it, must not stay in the
      // browser's history.
      if (outcome.kind === "connected") router.replace("/settings");
      else setProblem(outcome.message);
    });
    return () => {
      left = true;
    };
  }, [router, code, state, googleError, tenantId]);

  if (problem === null) return <MailboxReturnWaiting />;

  return (
    <div className="max-w-xl rounded-xl border border-brand-navy/15 bg-white p-6">
      <h1 className="text-lg font-semibold">The mailbox was not connected</h1>
      <p role="alert" className="mt-3 text-sm text-red-700">
        {problem}
      </p>
      <p className="mt-2 text-sm text-brand-light-navy">
        Nothing was changed. Go back to Settings and click &quot;Connect mailbox&quot; again.
      </p>
      <Link href="/settings" className={`mt-5 px-4 py-2 ${LINK_BUTTON_CLASSES}`}>
        Back to Settings
      </Link>
    </div>
  );
}
