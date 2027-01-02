"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { DataRow, StatusPill, TechLabel } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";
import type { SessionStatus } from "@/features/sessions/lifecycle";
import { approveJoinRequest, openRegistration, rejectJoinRequest, removeParticipant, type JoinActionState } from "./actions";
import { btn, ConfirmAction } from "./JoinControls";
import { canOpenRegistration, seatsLeft, type Applicant, type OrganizerParticipation } from "./model";

function ApplicantInfo({ a }: { a: Applicant | null }) {
  const t = useTranslations("participation.organizer");
  if (!a) return <p className="text-sm text-ash">{t("noProfile")}</p>;
  return (
    <div className="min-w-0">
      <p className="break-words font-display text-xl leading-tight">{a.alias ?? a.username}</p>
      <p className="break-words font-mono text-xs text-ash">@{a.username}</p>
      <p className="mt-1 font-mono text-[11px] uppercase tracking-widest text-ash">
        {a.regionCode ? `${t("region")} ${a.regionCode}` : t("regionNone")} · {t("verification")} {a.verificationLevel ?? "0"}
      </p>
    </div>
  );
}

function ApproveButton({ requestId, sessionId, disabled }: { requestId: string; sessionId: string; disabled: boolean }) {
  const t = useTranslations();
  const [state, formAction, pending] = useActionState<JoinActionState, FormData>(approveJoinRequest, {});
  return (
    <form action={formAction} className="space-y-1">
      <input type="hidden" name="requestId" value={requestId} /><input type="hidden" name="sessionId" value={sessionId} />
      {state.error && <p role="alert" className="border border-signal p-2 text-xs">{t(state.error)}</p>}
      <button type="submit" disabled={disabled || pending} className={cn(btn, "border-signal bg-signal text-obsidian")}>{pending ? t("participation.working") : t("participation.organizer.approve")}</button>
    </form>
  );
}

function OpenRegistration({ sessionId }: { sessionId: string }) {
  const t = useTranslations("participation.organizer");
  return <ConfirmAction action={openRegistration} fields={{ sessionId }} trigger={t("open")} triggerClass="border-signal bg-signal text-obsidian" title={t("openTitle")} body={t("openBody")} confirm={t("openConfirm")} />;
}

/**
 * Organizer-only. Shows capacity and seats, the pending requests with approve/reject, and the active participants with removal. The database decides
 * every outcome (capacity is checked atomically on approval); this only hides controls that cannot apply.
 */
export function OrganizerPanel({ sessionId, status, capacity, data, failed, checkInOpen = false, absentIds = [] }: {
  sessionId: string; status: SessionStatus; capacity: number; data: OrganizerParticipation | null; failed: boolean;
  /** M4: the roster is frozen once check-in opens; absent riders are removed from the arrival board (after the deadline). */
  checkInOpen?: boolean; absentIds?: string[];
}) {
  const t = useTranslations("participation.organizer");
  const taken = data?.active.length ?? 0;
  const left = seatsLeft(capacity, taken);
  const decidable = (status === "open" || status === "full") && !checkInOpen;
  const removable = status === "open" || status === "full" || status === "in_progress";
  return (
    <section aria-label={t("title")} className="space-y-4">
      <h2 className="font-display text-2xl">{t("title")}</h2>
      {failed && <p role="alert" className="border border-signal p-3 text-sm">{t("loadFailed")}</p>}
      <div>
        <DataRow k={t("capacity")} v={String(capacity)} />
        {data && <DataRow k={t("taken")} v={String(taken)} />}
        {data && <DataRow k={t("seatsLeft")} v={String(left)} />}
      </div>
      {data && status !== "draft" && left === 0 && <p role="status" className="border border-signal p-3 text-sm text-signal">{t("fullBanner")}</p>}
      {canOpenRegistration(status) && !checkInOpen && (
        <div className="space-y-2"><p className="text-sm text-ash">{t("openHint")}</p><OpenRegistration sessionId={sessionId} /></div>
      )}
      {status === "draft" && <p className="text-sm text-ash">{t("draftHint")}</p>}
      {(status === "completed" || status === "cancelled" || status === "expired") && <p className="text-sm text-ash">{t("endedHint")}</p>}
      {status === "in_progress" && <p className="text-sm text-ash">{t("startedHint")}</p>}

      {data && (
        <div className="space-y-2">
          <h3 className="font-display text-xl">{t("pendingTitle")} · {data.pending.length}</h3>
          {data.pending.length === 0 ? <p className="text-sm text-ash">{t("pendingEmpty")}</p> : (
            <ul className="space-y-2">
              {data.pending.map((r) => (
                <li key={r.id} className="space-y-2 border border-line border-l-4 border-l-signal bg-graphite p-3">
                  <ApplicantInfo a={r.applicant} />
                  {r.vehicleLabel && <p className="font-mono text-xs text-acid">{r.vehicleLabel}</p>}
                  <TechLabel>{t("requestedAt")} {formatInZone(r.createdAt, "WIB")}</TechLabel>
                  {decidable ? (
                    <div className="flex flex-wrap gap-2">
                      <ApproveButton requestId={r.id} sessionId={sessionId} disabled={left === 0} />
                      <ConfirmAction action={rejectJoinRequest} fields={{ requestId: r.id, sessionId }} trigger={t("reject")} triggerClass="border-line text-bone" title={t("rejectTitle")} body={t("rejectBody")} confirm={t("rejectConfirm")} />
                    </div>
                  ) : <p className="text-xs text-ash">{t(checkInOpen ? "checkInOpen" : "notDecidable")}</p>}
                  {decidable && left === 0 && <p className="text-xs text-signal">{t("approveFull")}</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-ash">{t("applicantNote")}</p>
        </div>
      )}

      {data && (
        <div className="space-y-2">
          <h3 className="font-display text-xl">{t("activeTitle")} · {data.active.length}</h3>
          {data.active.length === 0 ? <p className="text-sm text-ash">{t("activeEmpty")}</p> : (
            <ul className="space-y-2">
              {data.active.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite p-3">
                  <div className="min-w-0 space-y-1">
                    <ApplicantInfo a={p.profile} />
                    {p.vehicleLabel && <p className="font-mono text-xs text-acid">{p.vehicleLabel}</p>}
                    <StatusPill>{t("activeBadge")}</StatusPill>
                  </div>
                  {removable && !(checkInOpen && absentIds.includes(p.id)) && <ConfirmAction action={removeParticipant} fields={{ participantId: p.id, sessionId }} trigger={t("remove")} triggerClass="border-signal text-signal" title={t("removeTitle")} body={t("removeBody")} confirm={t("removeConfirm")} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
