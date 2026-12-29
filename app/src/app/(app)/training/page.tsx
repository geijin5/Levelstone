import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { appContext } from "@/lib/context";
import { can } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/util/periods";
import { myTraining, trainees, trainingItems } from "@/lib/services/training";
import { Card, EmptyState, Table, TBody, Td, Th, THead, Tr, formatDate } from "@/components/ui";
import { PageBody, PageHeader, TableSkeleton } from "@/components/app/page-header";
import { ListEditor, MyList, SignOff, StarterButton } from "./controls";

export const metadata: Metadata = { title: "Training" };
type SP = Promise<{ person?: string }>;

function Progress({ done, total }: { done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className="flex items-center gap-2">
      <span className="h-2 w-28 overflow-hidden rounded-full bg-surface-sunken" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></span>
      <span className="text-sm">{done} of {total}</span>
    </span>
  );
}

async function Body({ searchParams }: { searchParams: SP }) {
  const [{ db, company, user }, sp] = await Promise.all([appContext(), searchParams]);
  const owner = can(company.role, "write");
  if (!owner) {
    const items = await myTraining(db, company.id, user.id);
    if (!items.length) return <EmptyState title="No training list yet" icon={<GraduationCap aria-hidden />} body="The owner hasn’t set one up. Ask them what to learn first." />;
    const done = items.filter((i) => i.done_at).length;
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><Progress done={done} total={items.length} />{done === items.length && <span className="text-sm font-semibold text-success">All done. Nice work!</span>}</div>
        <p className="text-sm text-muted">Tick each one once you can do it on your own. The owner signs them off.</p>
        <MyList items={items} />
      </div>
    );
  }
  const [items, people] = await Promise.all([trainingItems(db, company.id), trainees(db, company.id)]);
  if (!items.length) return <EmptyState title="A training list for new people" icon={<GraduationCap aria-hidden />} body="Each person ticks off what they’ve learned on their phone: allergy rules, the register, recipes, opening and closing. You see who’s finished and sign them off." action={<StarterButton />} />;
  const person = sp.person && isUuid(sp.person) ? people.people.find((p) => p.user_id === sp.person) : null;
  if (person) {
    const list = await myTraining(db, company.id, person.user_id);
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <Link href="/training" className="text-sm text-accent underline">Everyone</Link>
        <h2 className="text-lg font-semibold">{person.email}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3"><Progress done={person.done} total={people.total} />{person.done > person.signed_off && <SignOff userId={person.user_id} email={person.email} />}</div>
        <MyList items={list} readOnly />
      </div>
    );
  }
  const staff = people.people.filter((p) => p.role === "staff" || p.done > 0);
  return (
    <div className="flex flex-col gap-6">
      <Card title="Who’s finished">
        {staff.length ? (
          <Table aria-label="Training progress">
            <THead><Tr><Th>Person</Th><Th>Done</Th><Th>Signed off</Th><Th>Last ticked</Th></Tr></THead>
            <TBody>
              {staff.map((p) => (
                <Tr key={p.user_id}>
                  <Td><Link href={`/training?person=${p.user_id}`} className="text-accent underline">{p.email}</Link></Td>
                  <Td><Progress done={p.done} total={people.total} /></Td>
                  <Td>{p.signed_off === people.total ? "All" : p.signed_off ? `${p.signed_off}` : "None yet"}</Td>
                  <Td>{p.last_done ? formatDate(p.last_done.slice(0, 10)) : "—"}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : <p className="text-sm text-muted">No shop staff yet. Invite them in <Link href="/settings/users" className="text-accent underline">Settings → Users</Link> as Shop staff, and they’ll see this list on their phone.</p>}
      </Card>
      <Card title={`The list (${items.length})`}><ListEditor items={items} /></Card>
    </div>
  );
}

export default function TrainingPage({ searchParams }: { searchParams: SP }) {
  return (
    <>
      <PageHeader title="Training" description="What each new person learns, ticked off as they go." />
      <PageBody><Suspense fallback={<TableSkeleton rows={6} />}><Body searchParams={searchParams} /></Suspense></PageBody>
    </>
  );
}
