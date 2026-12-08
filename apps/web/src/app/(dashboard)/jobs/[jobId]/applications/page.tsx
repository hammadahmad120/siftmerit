import { JobApplications } from "@/components/job-applications";

// Step 2, the applications, at `/jobs/<id>/applications`. The job's email
// list is asked for only when this page is opened.
export default function JobApplicationsPage() {
  return <JobApplications />;
}
