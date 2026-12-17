"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { StatusPill } from "@/components/ui";
import { useServerClock } from "@/features/directions/useServerClock";
import { removeParticipant } from "@/features/participation/actions";
import { btn, ConfirmAction } from "@/features/participation/JoinControls";
import { cn } from "@/lib/cn";
import { extendDeadline, openCheckIn, startSession, verifyManually, type ArrivalActionState } from "./actions";
import { Deadline } from "./Deadline";
import { absentOf, MAX_EXTENSIONS, RADIUS, startBlocker, type ArrivalBoardData } from "./model";

function OpenCheckIn({ sessionId, hasMeetingPoint }: { sessionId: string; hasMeetingPoint: boolean }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState<ArrivalActionState, FormData>(openCheckIn, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      <p className="text-sm text-ash">{t("arrival.board.openHint")}</p>
      {hasMeetingPoint ? (
        <label className="block text-sm">{t("arrival.board.radius")}
          <input type="number" name="radius" defaultValue={RADIUS.default} min={RADIUS.min} max={RADIUS.max} required className="mt-1 block min-h-11 w-32 border border-line bg-graphite px-3" />
        </label>
      ) : (
        <><input type="hidden" name="radius" value={RADIUS.default} /><p className="border border-line p-3 text-sm">{t("arrival.board.noMeetingPoint")}</p></>
      )}
      {state.error && <p role="alert" className="border border-signal p-3 text-sm">{t(state.error)}</p>}
      <button type="submit" disabled={pending} className={cn(btn, "border-signal text-signal")}>{t("arrival.board.open")}</button>
    </form>
  );
}

function Extend({ sessionId, used }: { sessionId: string; used: number }) {
  const t = useTranslations();
  const [state, action, pending] = useActionState<ArrivalActionState, FormData>(extendDeadline, {});
  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="sessionId" value={sessionId} /><input type="hidden" name="expected" value={used} />
      {state.error && <p role="alert" className="border border-signal p-2 text-xs">{t(state.error)}</p>}
      <button type="submit" disabled={pending || used >= MAX_EXTENSIONS} className={cn(btn, "border-line text-bone")}>{t("arrival.board.extend")}</button>
      <p className="text-xs text-ash">{t("arrival.board.extensions", { used, max: MAX_EXTENSIONS })}</p>
    </form>
  );
}

/**
 * Organizer-only arrival board and the explicit Start control. Shown while the session has not started. The database enforces every rule; this
 * only hides what cannot work. No rider position is shown, because none exists.
 */
export function ArrivalBoard({ sessionId, startsAt, endsAt, data }: { sessionId: string; startsAt: string; endsAt: string; data: ArrivalBoardData }) {
  const t = useTranslations();
  const now = useServerClock(Date.parse(data.server_now));
  const absent = absentOf(data);
  const blocker = startBlocker(data, startsAt, endsAt, now);
  const pastDeadline = !!data.deadline && now >= Date.parse(data.deadline);
  const ended = blocker === "ended";
  return (
    <section aria-label={t("arrival.board.title")} className="space-y-3 border border-line p-3">
      <h2 className="font-display text-2xl">{t("arrival.board.title")}</h2>
      {!data.opened && !ended && (blocker === "tooEarly"
        ? <p className="text-sm text-ash">{t("arrival.board.tooEarly")}</p>
        : <OpenCheckIn sessionId={sessionId} hasMeetingPoint={data.has_meeting_point} />)}
      {data.opened && data.deadline && <Deadline deadline={data.deadline} serverNow={data.server_now} />}
      {data.opened && !ended && absent.length > 0 && <Extend sessionId={sessionId} used={data.extensions_used} />}
      <p role="status" className="text-sm">{t("arrival.board.summary", { arrived: data.participants.length - absent.length, absent: absent.length })}</p>
      {data.participants.length > 0 && (
        <ul className="space-y-2">
          {data.participants.map((p) => (
            <li key={p.participant_id} className="flex flex-wrap items-center justify-between gap-2 border border-line bg-graphite p-3">
              <div className="min-w-0 space-y-1">
                <p className="break-words font-display text-xl leading-tight">{p.alias ?? p.username}</p>
                <p className="break-words font-mono text-xs text-ash">@{p.username}</p>
                <StatusPill>{t(p.verified ? (p.method === "manual" ? "arrival.board.arrivedManual" : "arrival.board.arrivedGps") : "arrival.board.absent")}</StatusPill>
              </div>
              {data.opened && !p.verified && (
                <div className="flex flex-wrap gap-2">
                  {!ended && <ConfirmAction action={verifyManually} fields={{ participantId: p.participant_id, sessionId }} trigger={t("arrival.board.verify")} triggerClass="border-line text-bone" title={t("arrival.board.verifyTitle")} body={t("arrival.board.verifyBody")} confirm={t("arrival.board.verifyConfirm")} />}
                  {pastDeadline && <ConfirmAction action={removeParticipant} fields={{ participantId: p.participant_id, sessionId }} trigger={t("participation.organizer.remove")} triggerClass="border-signal text-signal" title={t("participation.organizer.removeTitle")} body={t("participation.organizer.removeBody")} confirm={t("participation.organizer.removeConfirm")} />}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {blocker ? (
        <>
          <button type="button" disabled className={cn(btn, "w-full border-signal bg-signal text-obsidian")}>{t("arrival.board.start")}</button>
          <p className="text-xs text-ash">{t(`arrival.board.blocked.${blocker}`)}</p>
        </>
      ) : (
        <ConfirmAction action={startSession} fields={{ sessionId }} trigger={t("arrival.board.start")} triggerClass="border-signal bg-signal text-obsidian" title={t("arrival.board.startTitle")} body={t("arrival.board.startBody")} confirm={t("arrival.board.startConfirm")} />
      )}
      <p className="text-xs text-ash">{t("arrival.board.manualStart")}</p>
    </section>
  );
}
