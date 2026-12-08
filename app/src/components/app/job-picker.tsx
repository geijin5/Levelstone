import { appContext } from "@/lib/context";
import { jobChoices } from "@/lib/services/jobs";
import { JobSelect } from "./job-select";

/** which job a transaction belongs to, on its page; nothing at all when there are no jobs yet */
export async function JobPicker({ transactionId, canWrite }: { transactionId: string; canWrite: boolean }) {
  const { db, company } = await appContext();
  const { current, jobs } = await jobChoices(db, company.id, transactionId);
  if (!jobs.length) return null;
  return <JobSelect transactionId={transactionId} current={current} jobs={jobs} canWrite={canWrite} />;
}
