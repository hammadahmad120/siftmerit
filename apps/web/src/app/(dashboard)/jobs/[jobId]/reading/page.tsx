import { JobReadingStep } from "@/components/job-reading";

// The "reading" step, at `/jobs/<id>/reading`. Its first part is built: the
// button that starts a round of reading. The card with its numbers comes
// with a later task.
export default function JobStepPage() {
  return <JobReadingStep />;
}
