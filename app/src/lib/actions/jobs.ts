"use server";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { actionContext } from "@/lib/context";
import { UserError } from "@/lib/services/lists";
import { createJob, deleteJob, setJobStatus, setTransactionJob, updateJob } from "@/lib/services/jobs";

export type JobResult = { ok: true } | { ok: false; message: string; field?: string };

function fail(e: unknown): JobResult {
  unstable_rethrow(e);
  if (e instanceof UserError) return { ok: false, message: e.message, field: e.field };
  if (e instanceof ZodError) return { ok: false, message: e.issues[0].message, field: String(e.issues[0].path[0] ?? "") };
  console.error(e);
  return { ok: false, message: "That didn’t save. Try again." };
}

export async function createJobAction(input: { name: string; customerId: string | null; notes?: string | null }): Promise<JobResult> {
  let id: string;
  try {
    const { db, companyId } = await actionContext("write");
    id = await createJob(db, companyId, input);
    revalidatePath("/expenses/jobs");
  } catch (e) { return fail(e); }
  redirect(`/expenses/jobs/${id}`);
}

export async function updateJobAction(id: string, input: { name: string; customerId: string | null; notes?: string | null }): Promise<JobResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await updateJob(db, companyId, id, input);
    revalidatePath(`/expenses/jobs/${id}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function jobStatusAction(id: string, status: "active" | "done"): Promise<JobResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setJobStatus(db, companyId, id, status);
    revalidatePath("/expenses/jobs");
    revalidatePath(`/expenses/jobs/${id}`);
    return { ok: true };
  } catch (e) { return fail(e); }
}

export async function deleteJobAction(id: string): Promise<JobResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await deleteJob(db, companyId, id);
    revalidatePath("/expenses/jobs");
  } catch (e) { return fail(e); }
  redirect("/expenses/jobs");
}

export async function setTxnJobAction(txnId: string, jobId: string | null): Promise<JobResult> {
  try {
    const { db, companyId } = await actionContext("write");
    await setTransactionJob(db, companyId, txnId, jobId);
    revalidatePath("/expenses/jobs");
    return { ok: true };
  } catch (e) { return fail(e); }
}
