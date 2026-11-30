import { Suspense } from "react";
import { MailboxReturn, MailboxReturnWaiting } from "@/components/mailbox-return";

// The page Google sends the browser back to after "Connect mailbox", at
// `/settings/mailbox/callback`. This exact address is registered on our
// client at Google; Google refuses to send the browser anywhere else.
//
// The part that does the work reads the address (the one-time code is in it),
// which is why a `Suspense` stands around it: Next.js cannot always know the
// address when it prepares a page ahead of time.
export default function MailboxReturnPage() {
  return (
    <Suspense fallback={<MailboxReturnWaiting />}>
      <MailboxReturn />
    </Suspense>
  );
}
