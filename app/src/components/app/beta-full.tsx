import { LEGAL } from "@/lib/brand";

/** what to say when the free beta has no places left (sign-up and setup) */
export function BetaFullNotice({ signedUp }: { signedUp: boolean }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        We’re keeping the beta small so we can talk to everyone in it, and every place is taken right now.
        {signedUp ? " Your account is kept: come back here and you can set up your books as soon as a place opens." : " When places open, we’ll let more people in."}
      </p>
      {LEGAL.contactEmail && (
        <p>
          Write to <a href={`mailto:${LEGAL.contactEmail}`} className="text-accent underline underline-offset-4">{LEGAL.contactEmail}</a> and we’ll tell you when there’s room.
        </p>
      )}
    </div>
  );
}
