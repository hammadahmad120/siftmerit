import { MailboxSettings } from "@/components/mailbox-settings";

// The page at `/settings`, opened from the menu. It holds what a company sets
// once. So far that is one thing: the mailbox the applications arrive in.
export default function SettingsPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold">Settings</h1>
      <MailboxSettings />
    </>
  );
}
