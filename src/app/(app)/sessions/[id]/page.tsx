import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DataRow, EmptyState, TechLabel } from "@/components/ui";
import { ArrivalBoard } from "@/features/arrival/ArrivalBoard";
import { AutoRefresh } from "@/features/arrival/AutoRefresh";
import { absentOf } from "@/features/arrival/model";
import { getArrivalBoard } from "@/features/arrival/queries";
import { SessionChatPanel } from "@/features/chat/SessionChatPanel";
import { LiveParticipantMiniMap } from "@/features/live-session/LiveParticipantMiniMap";
import { SessionRosterPanel } from "@/features/live-session/SessionRosterPanel";
import { LifecycleActions } from "@/features/sessions/LifecycleActions";
import { MeetingPointPicker } from "@/features/sessions/MeetingPointPicker";
import { OrganizerDashboard, type DashboardTab } from "@/features/sessions/OrganizerDashboard";
import { getMySession, getSessionGeometry, getSessionRevampMeta } from "@/features/sessions/queries";
import { VenueGeometry } from "@/features/sessions/VenueGeometry";
import { RouteSection } from "@/features/sessions/RouteSection";
import { OrganizerPanel } from "@/features/participation/OrganizerPanel";
import { getOrganizerParticipation } from "@/features/participation/queries";
import { getSessionRoutes } from "@/features/sessions/routeLink";
import { directionsVisible } from "@/features/directions/access";
import { resolveDestination } from "@/features/directions/directionsUrl";
import { getOrganizerRoute, getVenuePoint, serverNowMs } from "@/features/directions/queries";
import { SessionLogistics } from "@/features/directions/SessionLogistics";
import { canEditRoute, editScope, groupOf, publishBlockedByRoute, routePolicy } from "@/features/sessions/lifecycle";
import { AnonymousResultsBoard } from "@/features/timing/AnonymousResultsBoard";
import { getSessionRaceResults } from "@/features/timing/queries";
import { resolveMapProvider } from "@/lib/map/provider";
import { formatInZone, ZONE_CODES } from "@/lib/time/zones";

// Owner-private page: precise coordinates are rendered here, so it must never be statically generated or cached.
export const dynamic = "force-dynamic";
export const revalidate = 0;

function parseTab(raw: string | undefined): DashboardTab {
  if (raw === "requests" || raw === "livemap" || raw === "chat") return raw;
  return "overview";
}

export default async function SessionDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const sp: { tab?: string } = searchParams ? await searchParams : {};
  const t = await getTranslations("sessions");
  const { session: s, failed } = await getMySession(id);
  if (failed) throw new Error("session load failed");
  if (!s) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <EmptyState title={t("detail.notFound")} hint={t("detail.notFoundHint")} />
        <Link href="/sessions" className="mt-4 inline-block text-signal">
          {t("back")}
        </Link>
      </div>
    );
  }

  const scope = editScope(s.status);
  const compete = groupOf(s.category) === "compete";
  const policy = routePolicy(s.category);
  const [routes, geometryRes, revampRes] = await Promise.all([
    policy === "prohibited" ? Promise.resolve(null) : getSessionRoutes(s.id),
    s.venue_id ? getSessionGeometry(s.id) : Promise.resolve({ geometry: null, failed: false }),
    getSessionRevampMeta(s.id),
  ]);
  const geometry = geometryRes.geometry;
  const revamp = revampRes.meta;
  const participation = s.status === "draft" ? { data: null, failed: false } : await getOrganizerParticipation(s.id);
  // Arrival verification and the explicit Start control (Phase 6 M4). Only before the session starts.
  const preStart = s.status === "published" || s.status === "open" || s.status === "full";
  const arrivals = preStart ? await getArrivalBoard(s.id) : { data: null, failed: false };
  const resultsEligible =
    compete &&
    (s.status === "in_progress" ||
      s.status === "completed" ||
      s.status === "cancelled" ||
      s.status === "expired");
  const raceResults = resultsEligible ? await getSessionRaceResults(s.id) : { data: null, failed: false };
  const routeBlocked = publishBlockedByRoute(s.category, !!routes?.linked);
  // Countdown and directions (Phase 6 M3). Private data is fetched only while directions can be shown.
  const serverNow = serverNowMs();
  const directionsLive = directionsVisible(s.status, s.ends_at, serverNow);
  const [linkedRoute, venue] = await Promise.all([
    directionsLive && routes?.linked ? getOrganizerRoute(routes.linked.id) : { route: null, failed: false },
    directionsLive && !s.meeting_point && s.venue_id ? getVenuePoint(s.venue_id) : { point: null, failed: false },
  ]);
  const destination = directionsLive ? resolveDestination(s.meeting_point, venue.point) : null;
  const provider = resolveMapProvider();
  const isTerminal = s.status === "completed" || s.status === "cancelled" || s.status === "expired";
  const registrationClosed = revamp?.registration_closed ?? s.registration_closed ?? false;

  const overviewSlot = (
    <div className="space-y-5">
      {revamp?.payment_status === "coming_soon" && (
        <div role="note" className="border border-signal bg-graphite p-3 text-xs">
          <strong className="font-mono uppercase tracking-wider text-signal">
            {t("premium.paymentComingSoonTitle")}
          </strong>
          <p className="mt-1 text-ash">{t("premium.paymentComingSoonBody")}</p>
        </div>
      )}

      {routeBlocked && s.status === "draft" && (
        <p id="route-block-hint" role="note" className="border border-signal/60 bg-graphite p-2.5 text-xs text-signal">
          {t("route.missingBlock")}
        </p>
      )}
      {(s.status === "draft" || scope === "wording" || scope === "none") && (
        <p role="note" className="text-xs text-ash">
          {s.status === "draft"
            ? t("detail.draftHint")
            : scope === "wording"
              ? t("detail.liveHint")
              : t("detail.readOnly")}
        </p>
      )}

      <SessionLogistics
        sessionId={s.id}
        status={s.status}
        startsAt={s.starts_at}
        endsAt={s.ends_at}
        serverNow={serverNow}
        destination={
          destination ? { lat: destination.point.lat, lng: destination.point.lng, source: destination.source } : null
        }
        hasRoute={!!routes?.linked}
        route={linkedRoute.route}
        provider={provider}
      />

      {preStart && <AutoRefresh />}
      {arrivals.failed && (
        <p role="alert" className="border border-signal p-3 text-sm">
          {(await getTranslations("arrival.board"))("loadFailed")}
        </p>
      )}
      {arrivals.data && (
        <ArrivalBoard sessionId={s.id} startsAt={s.starts_at} endsAt={s.ends_at} data={arrivals.data} />
      )}
      {raceResults.data && <AnonymousResultsBoard data={raceResults.data} showFullPageLink />}

      {routes && policy !== "prohibited" && (
        <RouteSection
          sessionId={s.id}
          policy={policy}
          canEdit={canEditRoute(s.category, s.status)}
          linked={routes.linked}
          available={routes.available}
          failed={routes.failed}
        />
      )}

      {revamp?.touring_checkpoints && revamp.touring_checkpoints.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-display text-2xl">{t("detail.checkpoints")}</h2>
          <ol className="space-y-1.5 border border-line bg-graphite p-3">
            {revamp.touring_checkpoints.map((cp, idx) => (
              <li
                key={`${cp.name}-${idx}`}
                className="border-b border-line/70 pb-1.5 last:border-b-0 last:pb-0"
              >
                <p className="text-sm font-medium text-bone">
                  #{idx + 1} · {cp.name}
                </p>
                <p className="font-mono text-xs text-ash">
                  {cp.lat}, {cp.lng}
                  {cp.note ? ` · ${cp.note}` : ""}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="space-y-1">
        <h2 className="font-display text-2xl">{t("detail.schedule")}</h2>
        {(
          [
            ["start", s.starts_at],
            ["end", s.ends_at],
          ] as const
        ).map(([k, iso]) => (
          <div key={k} className="border-b border-line py-2">
            <TechLabel>{t(`detail.${k}`)}</TechLabel>
            <ul className="mt-1 font-mono text-sm">
              {ZONE_CODES.map((z) => (
                <li key={z}>{formatInZone(iso, z)}</li>
              ))}
            </ul>
          </div>
        ))}
        <p className="font-mono text-[11px] text-ash">{t("detail.zonesNote")}</p>
      </section>

      <section>
        <h2 className="font-display text-2xl">{t("detail.info")}</h2>
        <DataRow k={t("detail.capacityLabel")} v={String(s.capacity)} />
        <DataRow
          k={t("detail.vehicle")}
          v={s.vehicle_kind ? (await getTranslations("discovery"))(`vehicle.${s.vehicle_kind}`) : t("vehicleAny")}
        />
        {s.destination_label && <DataRow k={t("detail.destination")} v={s.destination_label} />}
        {revamp?.drag_config && (
          <DataRow
            k={t("detail.dragConfig")}
            v={`${revamp.drag_config.distance_m} m · ${(await getTranslations("create"))(`drag.mode.${revamp.drag_config.timing_mode}`)}${revamp.drag_config.tree_mode ? ` · ${(await getTranslations("create"))(`drag.tree.${revamp.drag_config.tree_mode}`)}` : ""}`}
          />
        )}
        {revamp &&
          (revamp.session_kind === "track_day_solo" || revamp.session_kind === "track_day_multiplayer") && (
            <DataRow
              k={t("detail.trackRouteMode")}
              v={(await getTranslations("create"))(
                revamp.track_route_mode === "custom_venue_route"
                  ? "trackDay.customVenueRoute"
                  : "trackDay.presetCircuit",
              )}
            />
          )}
        <div className="mt-3 space-y-3">
          <div>
            <TechLabel>{t("detail.description")}</TechLabel>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {s.description ?? <span className="text-ash">{t("detail.noDescription")}</span>}
            </p>
          </div>
          <div>
            <TechLabel>{t("detail.requirements")}</TechLabel>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm">
              {s.requirements ?? <span className="text-ash">{t("detail.noRequirements")}</span>}
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-display text-2xl">{t("detail.location")}</h2>
        {compete || s.venue ? (
          <>
            <DataRow
              k={t("detail.venue")}
              v={s.venue ? `${s.venue.name} · ${s.venue.province}` : t("venueUnavailable")}
            />
            <p className="text-xs text-ash">{t("detail.venueOnly")}</p>
          </>
        ) : (
          <>
            {s.area_label && <DataRow k={t("detail.area")} v={s.area_label} />}
            {s.meeting_point && (
              <DataRow k={t("detail.coords")} v={`${s.meeting_point.lat}, ${s.meeting_point.lng}`} />
            )}
            <p role="note" className="border border-signal p-3 text-sm">
              {t("detail.ownerOnly")}
            </p>
            {s.meeting_point && (
              <MeetingPointPicker
                provider={provider}
                value={s.meeting_point}
                readOnly
                label={t("detail.mapLabel")}
              />
            )}
            {s.residential_confirmed && <p className="text-xs text-ash">{t("detail.residentialYes")}</p>}
          </>
        )}
      </section>

      {geometry && <VenueGeometry geometry={geometry} provider={provider} />}
    </div>
  );

  const requestsSlot = (
    <div className="space-y-5">
      <OrganizerPanel
        sessionId={s.id}
        status={s.status}
        capacity={s.capacity}
        data={participation.data}
        failed={participation.failed}
        checkInOpen={!!arrivals.data?.opened}
        absentIds={arrivals.data ? absentOf(arrivals.data).map((p) => p.participant_id) : []}
      />
      {directionsLive && (
        <SessionRosterPanel
          sessionId={s.id}
          active={directionsLive}
          plannedRouteCoords={linkedRoute.route?.coordinates ?? null}
        />
      )}
    </div>
  );

  const liveMapSlot = (
    <div className="space-y-5">
      <LiveParticipantMiniMap
        sessionId={s.id}
        active={directionsLive}
        provider={provider}
        destination={destination?.point ?? s.meeting_point ?? null}
        plannedRouteCoords={linkedRoute.route?.coordinates ?? null}
      />
      {directionsLive && (
        <SessionRosterPanel
          sessionId={s.id}
          active={directionsLive}
          plannedRouteCoords={linkedRoute.route?.coordinates ?? null}
        />
      )}
    </div>
  );

  const chatSlot = <SessionChatPanel sessionId={s.id} readOnly={isTerminal} />;

  return (
    <OrganizerDashboard
      sessionId={s.id}
      title={s.title}
      category={s.category}
      sessionKind={revamp?.session_kind ?? s.session_kind}
      paymentStatus={revamp?.payment_status ?? s.payment_status}
      status={s.status}
      registrationClosed={registrationClosed}
      checkInOpen={!!arrivals.data?.opened}
      startsAt={s.starts_at}
      capacity={s.capacity}
      activeCount={participation.data?.active.length ?? 0}
      pendingCount={participation.data?.pending.length ?? 0}
      initialTab={parseTab(sp?.tab)}
      lifecycleSlot={<LifecycleActions id={s.id} status={s.status} routeBlocked={routeBlocked} />}
      overviewSlot={overviewSlot}
      requestsSlot={requestsSlot}
      liveMapSlot={liveMapSlot}
      chatSlot={chatSlot}
      footerSlot={
        <p className="font-mono text-[11px] text-ash">
          {t("detail.created")} {formatInZone(s.created_at, "WIB")} · {t("detail.updated")}{" "}
          {formatInZone(s.updated_at, "WIB")}
        </p>
      }
    />
  );
}
