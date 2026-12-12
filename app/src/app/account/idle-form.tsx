"use client";
import { useActionState } from "react";
import { Banner, Button, Field, Select } from "@/components/ui";
import { setIdleAction } from "@/app/(auth)/actions";
import { IDLE_CHOICES } from "@/lib/auth/idle";

export function IdleForm({ minutes }: { minutes: number }) {
  const [s, act, pending] = useActionState(setIdleAction, {});
  return (
    <form action={act} className="flex max-w-sm flex-col gap-4">
      {s.done && <Banner tone="success" title="Saved" />}
      {s.error && <Banner tone="danger" title={s.error} />}
      <Field label="Sign me out after" help="With no clicks, typing or scrolling. You get a warning a minute before.">
        <Select key={minutes} name="minutes" defaultValue={String(minutes)}>
          {IDLE_CHOICES.map((c) => <option key={c.minutes} value={c.minutes}>{c.label}</option>)}
        </Select>
      </Field>
      <div><Button type="submit" variant="secondary" loading={pending}>Save</Button></div>
    </form>
  );
}
