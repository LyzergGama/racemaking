"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { StatusPill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";
import { CategoryChips, SessionStatusBadge } from "@/features/sessions/StatusBadge";
import { groupOf } from "@/features/sessions/lifecycle";
import { WithdrawButton } from "./JoinControls";
import { deriveRiderState, type MyJoinRequest } from "./model";

/** The rider's own history. Public-safe fields only: no title and no private point. Private details are one tap away, but only for an active participant. */
export function MyRequestsList({ requests }: { requests: MyJoinRequest[] }) {
  const t = useTranslations("participation.rider");
  return (
    <ul className="space-y-3">
      {requests.map((r) => {
        const live = deriveRiderState(requests, r.sessionId);
        const member = r.status === "approved" && r.participantStatus === "active";
        const label = r.status === "approved" ? (r.participantStatus === "removed" ? "removed" : r.participantStatus === "left" ? "left" : "member") : r.status;
        return (
          <li key={r.requestId} className={cn("border border-line border-l-4 bg-graphite p-4", groupOf(r.sessionCategory) === "compete" ? "border-l-signal" : "border-l-acid")}>
            <div className="flex flex-wrap items-center justify-between gap-2"><CategoryChips category={r.sessionCategory} /><SessionStatusBadge status={r.sessionStatus} /></div>
            <p className="mt-2 font-mono text-xs text-ash">{formatInZone(r.startsAt, "WIB")}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2"><StatusPill>{t(`state.${label}`)}</StatusPill><span className="text-xs text-ash">{t(`stateHint.${label}`)}</span></div>
            <div className="mt-3 flex flex-wrap gap-2">
              {member && live.kind === "member" && <Link href={`/sessions/joined/${r.sessionId}`} className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal">{t("viewPrivate")}</Link>}
              {r.status === "pending" && <WithdrawButton requestId={r.requestId} sessionId={r.sessionId} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
