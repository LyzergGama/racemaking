"use client";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { DataRow, StatusPill, TechLabel } from "@/components/ui";
import type { SessionStatus } from "@/features/sessions/lifecycle";
import { LeaveButton, RequestJoinButton, WithdrawButton } from "./JoinControls";
import { canRequestJoin, registrationPhase, type RiderState } from "./model";
import { useMyJoinRequests, type JoinReadClient, type RiderGarageVehicle, type RiderLoad } from "./useMyJoinRequests";

/** Presentational: everything a rider sees about joining one session. Capacity, status, and acceptsRequests come from the public projection; seats taken are never public. */
export function JoinPanelView({
  sessionId,
  sessionStatus,
  acceptsRequests = sessionStatus === "open",
  capacity,
  requiredVehicleKind = null,
  load,
  onChanged,
}: {
  sessionId: string;
  sessionStatus: SessionStatus;
  acceptsRequests?: boolean;
  capacity: number;
  requiredVehicleKind?: "car" | "motorcycle" | null;
  load: RiderLoad;
  onChanged?: () => void;
}) {
  const t = useTranslations("participation.rider");
  const phase = registrationPhase(sessionStatus, acceptsRequests);
  return (
    <section aria-label={t("title")} className="space-y-2 border-t border-line pt-3">
      <TechLabel>{t("title")}</TechLabel>
      <DataRow k={t("capacity")} v={t("capacityValue", { n: capacity })} />
      <p role="status" className={phase === "full" || phase === "frozen" ? "text-sm text-signal" : "text-sm text-ash"}>{t(`phase.${phase}`)}</p>
      {(load.status === "loading" || load.status === "idle") && <p role="status" className="text-xs text-ash">{t("loading")}</p>}
      {load.status === "signed_out" && <p className="text-sm"><Link href="/login" className="text-signal underline">{t("signIn")}</Link></p>}
      {load.status === "error" && <p role="status" className="text-xs text-ash">{t("unavailable")}</p>}
      {load.status === "ready" && load.isOrganizer && (
        <p className="text-sm text-ash">{t("own")} <Link href={`/sessions/${sessionId}`} className="text-signal underline">{t("ownLink")}</Link></p>
      )}
      {load.status === "ready" && !load.isOrganizer && (
        <RiderActions
          sessionId={sessionId}
          sessionStatus={sessionStatus}
          acceptsRequests={acceptsRequests}
          state={load.state}
          vehicles={load.vehicles}
          requiredVehicleKind={requiredVehicleKind}
          onChanged={onChanged}
        />
      )}
      <p className="text-xs text-ash">{t("privateNote")}</p>
    </section>
  );
}

function RiderActions({
  sessionId,
  sessionStatus,
  acceptsRequests,
  state,
  vehicles,
  requiredVehicleKind,
  onChanged,
}: {
  sessionId: string;
  sessionStatus: SessionStatus;
  acceptsRequests: boolean;
  state: RiderState;
  vehicles?: RiderGarageVehicle[];
  requiredVehicleKind?: "car" | "motorcycle" | null;
  onChanged?: () => void;
}) {
  const t = useTranslations("participation.rider");
  const label = state.kind !== "none" && <StatusPill>{t(`state.${state.kind}`)}</StatusPill>;
  return (
    <div className="space-y-2">
      {label}
      {state.kind !== "none" && <p className="text-xs text-ash">{t(`stateHint.${state.kind}`)}</p>}
      {state.kind === "pending" && <WithdrawButton requestId={state.requestId} sessionId={sessionId} onChanged={onChanged} />}
      {state.kind === "member" && (
        <div className="flex flex-wrap gap-2">
          <Link href={`/sessions/joined/${sessionId}`} className="inline-flex min-h-11 items-center border border-signal px-4 font-display text-lg tracking-wide text-signal">{t("viewPrivate")}</Link>
          <LeaveButton sessionId={sessionId} onChanged={onChanged} />
        </div>
      )}
      {canRequestJoin(state, sessionStatus, acceptsRequests) && (
        <RequestJoinButton
          sessionId={sessionId}
          vehicles={vehicles}
          requiredVehicleKind={requiredVehicleKind}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

/** Used by discovery previews and nearby/premium cards: loads the viewer's state + Garage vehicles and reloads after every successful action. */
export function JoinPanel({
  sessionId,
  sessionStatus,
  acceptsRequests = sessionStatus === "open",
  capacity,
  requiredVehicleKind = null,
  enabled = true,
  getClient,
}: {
  sessionId: string;
  sessionStatus: SessionStatus;
  acceptsRequests?: boolean;
  capacity: number;
  requiredVehicleKind?: "car" | "motorcycle" | null;
  enabled?: boolean;
  getClient?: () => JoinReadClient;
}) {
  const { load, reload } = useMyJoinRequests(sessionId, enabled, getClient);
  return (
    <JoinPanelView
      sessionId={sessionId}
      sessionStatus={sessionStatus}
      acceptsRequests={acceptsRequests}
      capacity={capacity}
      requiredVehicleKind={requiredVehicleKind}
      load={load}
      onChanged={reload}
    />
  );
}
