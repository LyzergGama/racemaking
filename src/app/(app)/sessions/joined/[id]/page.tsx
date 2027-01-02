import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { DataRow, EmptyState, StatusPill, TechLabel } from "@/components/ui";
import { AutoRefresh } from "@/features/arrival/AutoRefresh";
import { CheckInPanel } from "@/features/arrival/CheckInPanel";
import { getMyCheckIn } from "@/features/arrival/queries";
import { SessionChatPanel } from "@/features/chat/SessionChatPanel";
import { SessionRosterPanel } from "@/features/live-session/SessionRosterPanel";
import { LeaveButton, SwitchParticipantVehicleForm } from "@/features/participation/JoinControls";
import { deriveRiderState } from "@/features/participation/model";
import { getJoinedRoute, getJoinedSession, getMySessionVehicleState, listMyJoinRequests } from "@/features/participation/queries";
import { directionsVisible, hasEnded } from "@/features/directions/access";
import { resolveDestination } from "@/features/directions/directionsUrl";
import { ExpiryGate } from "@/features/directions/ExpiryGate";
import { getVenuePoint, serverNowMs } from "@/features/directions/queries";
import { SessionLogistics } from "@/features/directions/SessionLogistics";
import { MeetingPointPicker } from "@/features/sessions/MeetingPointPicker";
import { groupOf } from "@/features/sessions/lifecycle";
import { getSessionGeometry, getSessionRevampMeta } from "@/features/sessions/queries";
import { CategoryChips, SessionStatusBadge } from "@/features/sessions/StatusBadge";
import { VenueGeometry } from "@/features/sessions/VenueGeometry";
import { idSchema } from "@/features/sessions/schema";
import { RaceTimingHud } from "@/features/timing/RaceTimingHud";
import {
  getRaceSessionConfig,
  getSessionRaceResults,
  listCompatibleVehicles,
  listMyLaps,
} from "@/features/timing/queries";
import { resolveMapProvider } from "@/lib/map/provider";
import { formatInZone } from "@/lib/time/zones";
// Participant-private page: it renders the precise meeting point and the full route, so it must never be statically generated or cached.
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Private access is decided by the database on every request (get_joined_session / get_joined_session_route read the live membership row).
 * This page never decides it: when the RPC returns null the person sees at most their own request status, never a private field.
 */
export default async function JoinedSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const t = await getTranslations("participation.joined");
  const r = await getTranslations("participation.rider");
  const tm = await getTranslations("timing");
  const st = await getTranslations("sessions");
  const [{ session: s, failed }, mine] = await Promise.all([getJoinedSession(id), listMyJoinRequests()]);
  if (failed) throw new Error("joined session load failed");
  if (!s) {
    const state = deriveRiderState(mine.requests, id);
    const resultsCheck = state.kind === "none" ? { data: null, failed: false } : await getSessionRaceResults(id);
    if (state.kind === "none" && !resultsCheck.data) notFound(); // not a participant and never asked: indistinguishable from a missing session
    return (
      <div className="mx-auto max-w-xl space-y-4 p-4 md:p-8">
        <EmptyState title={t("noAccess")} hint={t("noAccessHint")} />
        {state.kind !== "none" && (
          <p className="flex flex-wrap items-center gap-2"><StatusPill>{r(`state.${state.kind}`)}</StatusPill><span className="text-xs text-ash">{r(`stateHint.${state.kind}`)}</span></p>
        )}
        {resultsCheck.data && (
          <div className="space-y-2 border border-line bg-graphite p-4">
            <p className="text-sm text-ash">{tm("results.postEndHint")}</p>
            <Link href={`/sessions/results/${id}`} className="inline-flex min-h-11 items-center border border-acid bg-acid px-4 font-display text-lg tracking-wide text-obsidian">
              {tm("results.openLink")}
            </Link>
          </div>
        )}
        <Link href="/sessions/requests" className="inline-flex min-h-11 items-center text-signal underline">{t("toRequests")}</Link>
      </div>
    );
  }
  const provider = resolveMapProvider();
  const checkIn = await getMyCheckIn(id); // M4: state only, never a coordinate
  const serverNow = serverNowMs();
  const directionsLive = directionsVisible(s.status, s.endsAt, serverNow);
  const ended = hasEnded(s.endsAt, serverNow);
  const timingEligible = !ended && s.status === "in_progress" && groupOf(s.category) === "compete" && !!checkIn.data?.verified;
  const [{ route }, { geometry }, venue, raceConfig, compatibleVehicles, mySessionLaps, revampRes, myVehicleState] = await Promise.all([
    directionsLive && s.hasRoute ? getJoinedRoute(id) : Promise.resolve({ route: null, failed: false }),
    s.venueId ? getSessionGeometry(id) : Promise.resolve({ geometry: null, failed: false }),
    directionsLive && !s.meetingPoint && s.venueId ? getVenuePoint(s.venueId) : Promise.resolve({ point: null, failed: false }),
    timingEligible ? getRaceSessionConfig(id) : Promise.resolve({ data: null, failed: false }),
    timingEligible ? listCompatibleVehicles(s.vehicleKind) : Promise.resolve([]),
    timingEligible ? listMyLaps(id, 20) : Promise.resolve({ data: null, failed: false }),
    getSessionRevampMeta(id),
    directionsLive ? getMySessionVehicleState(id, s.vehicleKind) : Promise.resolve({ currentVehicleId: null, currentVehicleLabel: null, vehicles: [] }),
  ]);
  const revamp = revampRes.meta;
  const destination = directionsLive ? resolveDestination(s.meetingPoint, venue.point) : null;
  const vehicle = s.vehicleKind ? (await getTranslations("discovery"))(`vehicle.${s.vehicleKind}`) : st("vehicleAny");
  return (
    <article className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Link href="/sessions/requests" className="rm-press inline-flex min-h-11 items-center gap-2 font-mono text-xs uppercase tracking-widest text-ash hover:text-bone"><ArrowLeft size={16} aria-hidden />{t("back")}</Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CategoryChips
            category={s.category}
            sessionKind={revamp?.session_kind}
            paymentStatus={revamp?.payment_status}
          />
          <SessionStatusBadge status={s.status} />
        </div>
        <h1 className="break-words font-display text-4xl leading-none tracking-wide md:text-5xl">{s.title}</h1>
        <div className="stripe" aria-hidden />
        <p className="font-mono text-xs text-ash">{t("organizer")} {s.organizer.alias ?? s.organizer.username} · @{s.organizer.username}</p>
      </header>
      <SessionLogistics sessionId={s.id} status={s.status} startsAt={s.startsAt} endsAt={s.endsAt} serverNow={serverNow}
        destination={destination ? { lat: destination.point.lat, lng: destination.point.lng, source: destination.source } : null}
        hasRoute={s.hasRoute} route={route} provider={provider} />
      {directionsLive && (
        <ExpiryGate endsAt={s.endsAt} serverNow={serverNow}>
          <div className="space-y-5">
            <SessionRosterPanel
              sessionId={s.id}
              active={directionsLive}
              plannedRouteCoords={route?.coordinates ?? null}
            />
            <SessionChatPanel sessionId={s.id} />
          </div>
        </ExpiryGate>
      )}
      {directionsLive && (
        <SwitchParticipantVehicleForm
          sessionId={s.id}
          currentVehicleId={myVehicleState.currentVehicleId}
          currentVehicleLabel={myVehicleState.currentVehicleLabel}
          vehicles={myVehicleState.vehicles}
        />
      )}
      <AutoRefresh />
      {checkIn.failed && <p role="alert" className="border border-signal p-3 text-sm">{(await getTranslations("arrival"))("loadFailed")}</p>}
      {!ended && checkIn.data && (s.status !== "in_progress" || checkIn.data.verified) && (
        <ExpiryGate endsAt={s.endsAt} serverNow={serverNow}><CheckInPanel sessionId={s.id} data={checkIn.data} /></ExpiryGate>
      )}
      {timingEligible && raceConfig.failed && (
        <p role="alert" data-testid="race-config-error" className="border border-signal bg-graphite p-3 text-sm text-signal">
          {tm("configLoadFailed")}
        </p>
      )}
      {timingEligible && raceConfig.data && (
        <ExpiryGate endsAt={s.endsAt} serverNow={serverNow}>
          {raceConfig.data.layout_kind === "closed_circuit" ? (
            <RaceTimingHud
              config={raceConfig.data}
              vehicles={compatibleVehicles}
              initialLaps={mySessionLaps.data ?? []}
            />
          ) : (
            <p role="note" className="border border-line bg-graphite p-3 text-sm text-ash">
              {tm("pointToPointNote")}
            </p>
          )}
        </ExpiryGate>
      )}
      {!ended && revamp?.touring_checkpoints && revamp.touring_checkpoints.length > 0 && (
        <ExpiryGate endsAt={s.endsAt} serverNow={serverNow}>
          <section className="space-y-2">
            <h2 className="font-display text-2xl">{st("detail.checkpoints")}</h2>
            <ol className="space-y-1.5 border border-line bg-graphite p-3">
              {revamp.touring_checkpoints.map((cp, idx) => (
                <li key={`${cp.name}-${idx}`} className="border-b border-line/70 pb-1.5 last:border-b-0 last:pb-0">
                  <p className="text-sm font-medium text-bone">#{idx + 1} · {cp.name}</p>
                  <p className="font-mono text-xs text-ash">{cp.lat}, {cp.lng}{cp.note ? ` · ${cp.note}` : ""}</p>
                </li>
              ))}
            </ol>
          </section>
        </ExpiryGate>
      )}
      <section className="space-y-1"><h2 className="font-display text-2xl">{t("schedule")}</h2>
        <DataRow k={t("start")} v={formatInZone(s.startsAt, "WIB")} /><DataRow k={t("end")} v={formatInZone(s.endsAt, "WIB")} />
        <DataRow k={t("capacity")} v={String(s.capacity)} /><DataRow k={t("vehicle")} v={vehicle} />
        {s.destinationLabel && <DataRow k={t("destination")} v={s.destinationLabel} />}
        {revamp?.drag_config && (
          <DataRow
            k={st("detail.dragConfig")}
            v={`${revamp.drag_config.distance_m} m · ${(await getTranslations("create"))(`drag.mode.${revamp.drag_config.timing_mode}`)}`}
          />
        )}
      </section>
      {(s.description || s.requirements) && (
        <section className="space-y-3">
          {s.description && <div><TechLabel>{t("description")}</TechLabel><p className="mt-1 whitespace-pre-wrap break-words text-sm">{s.description}</p></div>}
          {s.requirements && <div><TechLabel>{t("requirements")}</TechLabel><p className="mt-1 whitespace-pre-wrap break-words text-sm">{s.requirements}</p></div>}
        </section>
      )}
      <section className="space-y-2"><h2 className="font-display text-2xl">{t("location")}</h2>
        {s.venue && <DataRow k={t("venue")} v={`${s.venue.name} · ${s.venue.province}`} />}
        {s.areaLabel && <DataRow k={t("area")} v={s.areaLabel} />}
        {s.meetingPoint ? (
          // The precise point is private to live sessions: not sent at all after ends_at, and dropped from an open tab when ends_at arrives.
          !ended && (
            <ExpiryGate endsAt={s.endsAt} serverNow={serverNow}>
              <DataRow k={t("meetingPoint")} v={`${s.meetingPoint.lat}, ${s.meetingPoint.lng}`} />
              <MeetingPointPicker provider={provider} value={s.meetingPoint} readOnly label={t("mapLabel")} />
              <p role="note" className="border border-signal p-3 text-sm">{t("privateNote")}</p>
            </ExpiryGate>
          )
        ) : !s.venue && <p className="text-sm text-ash">{t("noPoint")}</p>}
      </section>
      {geometry && <VenueGeometry geometry={geometry} provider={provider} />}
      {(s.status === "open" || s.status === "full" || s.status === "in_progress") && <section className="space-y-2 border-t border-line pt-4"><p className="text-xs text-ash">{t("leaveHint")}</p><LeaveButton sessionId={s.id} /></section>}
    </article>
  );
}
