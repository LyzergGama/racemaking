"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bike, Car, Check, Navigation, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { EmptyState, StatusPill } from "@/components/ui";
import { approveJoinRequest, rejectJoinRequest } from "@/features/participation/actions";
import { btn } from "@/features/participation/JoinControls";
import type { SessionCategory, SessionKind } from "@/features/sessions/lifecycle";
import { getSessionVisualIdentity } from "@/features/sessions/visualIdentity";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";
import { markNotificationsRead } from "./actions";
import type { SessionNotification } from "./model";

type ResolvedOverride = "approved" | "rejected";

function JoinRequestNotificationActions({
  notification,
}: {
  notification: SessionNotification;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [resolved, setResolved] = useState<ResolvedOverride | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<ResolvedOverride | null>(null);
  const [isPending, startTransition] = useTransition();

  const requestId = notification.metadata?.request_id ?? null;
  const serverStatus = notification.request_status ?? null;
  const effectiveStatus = resolved ?? serverStatus;
  const sessionTerminal =
    notification.session_status === "cancelled" ||
    notification.session_status === "completed" ||
    notification.session_status === "expired";

  // Stale or already resolved notification: show clear non-interactive status badge
  if (effectiveStatus && effectiveStatus !== "pending") {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span
          data-testid="notification-request-resolved"
          className={cn(
            "inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest",
            effectiveStatus === "approved"
              ? "border-acid/60 bg-acid/10 text-acid"
              : "border-line bg-obsidian text-ash",
          )}
        >
          {t(`arrival.notifications.requestStatus.${effectiveStatus}`)}
        </span>
        <Link
          href={`/sessions/${notification.session_id}`}
          className="font-mono text-[11px] uppercase tracking-wider text-ash underline-offset-4 hover:text-bone hover:underline"
        >
          {t("arrival.notifications.manageSession")}
        </Link>
      </div>
    );
  }

  if (sessionTerminal || !requestId) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span
          data-testid="notification-request-stale"
          className="border border-line bg-obsidian px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-ash"
        >
          {t("arrival.notifications.requestStatus.stale")}
        </span>
      </div>
    );
  }

  const handleDecision = (decision: ResolvedOverride) => {
    if (isPending || resolved) return;
    setErrorKey(null);
    setPendingAction(decision);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("requestId", requestId);
      fd.set("sessionId", notification.session_id);
      const res =
        decision === "approved"
          ? await approveJoinRequest({}, fd)
          : await rejectJoinRequest({}, fd);
      setPendingAction(null);
      if (res.error) {
        setErrorKey(res.error);
        // If server reports request is no longer pending, refresh list so stale state updates immediately
        if (res.error === "participation.err.notPending" || res.error === "participation.err.notFound") {
          router.refresh();
        }
        return;
      }
      setResolved(decision);
      router.refresh();
    });
  };

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isPending}
          data-testid="notification-accept-btn"
          onClick={() => handleDecision("approved")}
          className={cn(
            btn,
            "inline-flex items-center gap-1.5 border-acid bg-acid font-semibold text-obsidian hover:opacity-90 disabled:opacity-50",
          )}
        >
          <Check size={14} aria-hidden />
          <span>
            {pendingAction === "approved"
              ? t("participation.working")
              : t("participation.approve")}
          </span>
        </button>

        <button
          type="button"
          disabled={isPending}
          data-testid="notification-decline-btn"
          onClick={() => handleDecision("rejected")}
          className={cn(
            btn,
            "inline-flex items-center gap-1.5 border-line bg-obsidian text-bone hover:border-signal hover:text-signal disabled:opacity-50",
          )}
        >
          <X size={14} aria-hidden />
          <span>
            {pendingAction === "rejected"
              ? t("participation.working")
              : t("participation.reject")}
          </span>
        </button>

        <Link
          href={`/sessions/${notification.session_id}`}
          className="ml-auto font-mono text-[11px] uppercase tracking-wider text-ash underline-offset-4 hover:text-bone hover:underline"
        >
          {t("arrival.notifications.manageSession")}
        </Link>
      </div>

      {errorKey && (
        <p role="alert" className="border border-signal bg-obsidian/90 px-2.5 py-1.5 text-xs text-signal">
          {t.has(errorKey) ? t(errorKey) : t("auth.generic")}
        </p>
      )}
    </div>
  );
}

export function NotificationsList({ items }: { items: SessionNotification[] }) {
  const t = useTranslations("arrival.notifications");
  const c = useTranslations("discovery.category");
  const sT = useTranslations("sessions");

  if (items.length === 0) return <EmptyState title={t("empty")} hint={t("emptyHint")} />;

  return (
    <div className="space-y-3">
      {items.some((n) => !n.read_at) && (
        <form action={markNotificationsRead}>
          <button type="submit" className={cn(btn, "border-line text-bone")}>
            {t("markRead")}
          </button>
        </form>
      )}

      <ul className="space-y-2.5">
        {items.map((n) => {
          const visual = getSessionVisualIdentity(
            (n.session_kind as SessionKind | null) ?? null,
            n.session_category as SessionCategory,
          );
          const Icon = visual.Icon;
          const kindLabel =
            n.session_kind && sT.has(`kind.${n.session_kind}`)
              ? sT(`kind.${n.session_kind}`)
              : c.has(n.session_category)
                ? c(n.session_category)
                : n.session_category;
          const distM = typeof n.metadata?.distance_m === "number" ? Math.round(n.metadata.distance_m) : null;
          const distText = distM !== null ? (distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`) : "—";
          const participantName = n.metadata?.participant_name ?? "Peserta";
          const requesterName = n.metadata?.requester_name ?? n.metadata?.requester_username ?? "Peserta";
          const requesterHandle = n.metadata?.requester_username;
          const vehicleLabel = n.metadata?.vehicle_label;
          const vehicleKind = n.metadata?.vehicle_kind;

          const body =
            n.kind === "join_request_received"
              ? t("joinRequestReceived", {
                  name: requesterName,
                  session: n.session_title ?? kindLabel,
                })
              : n.kind === "join_request_approved"
                ? t("joinRequestApproved", {
                    session: n.session_title ?? kindLabel,
                  })
                : n.kind === "join_request_rejected"
                  ? t("joinRequestRejected")
                  : n.kind === "arrival_extended" && n.new_deadline
                    ? t("extended", { time: formatInZone(n.new_deadline, "WIB") })
                    : n.kind === "participant_off_route"
                      ? t("participantOffRoute", { name: participantName, dist: distText })
                      : n.kind === "participant_behind"
                        ? t("participantBehind", { name: participantName, dist: distText })
                        : t("removed");

          const isApprovedActive =
            n.kind === "join_request_approved" &&
            n.session_status !== "cancelled" &&
            n.session_status !== "completed" &&
            n.session_status !== "expired";

          return (
            <li
              key={n.notification_id}
              data-notification-kind={n.kind}
              className="space-y-1.5 border border-line border-l-4 bg-graphite p-3.5"
              style={{
                borderLeftColor:
                  n.kind === "join_request_approved"
                    ? "#B6FF00"
                    : n.kind === "join_request_received"
                      ? visual.hex
                      : n.kind === "join_request_rejected"
                        ? "#FF4D24"
                        : visual.hex,
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-bone">
                  <Icon size={12} style={{ color: visual.hex }} aria-hidden />
                  <span>{kindLabel}</span>
                </span>
                <div className="flex items-center gap-2">
                  {!n.read_at && <StatusPill>{t("new")}</StatusPill>}
                  <span className="font-mono text-[10px] text-ash">
                    {formatInZone(n.created_at, "WIB")}
                  </span>
                </div>
              </div>

              <p className="text-sm font-medium text-bone">{body}</p>

              {/* Requester & selected Garage vehicle badge for organizer join-request notifications */}
              {n.kind === "join_request_received" && (vehicleLabel || requesterHandle) && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5 font-mono text-xs">
                  {requesterHandle && (
                    <span className="border border-line bg-obsidian px-2 py-0.5 text-ash">
                      @{requesterHandle}
                    </span>
                  )}
                  {vehicleLabel && (
                    <span
                      data-testid="notification-vehicle-badge"
                      className="inline-flex items-center gap-1.5 border border-acid/40 bg-obsidian px-2 py-0.5 text-bone"
                    >
                      {vehicleKind === "car" ? (
                        <Car size={12} className="text-acid" aria-hidden />
                      ) : (
                        <Bike size={12} className="text-acid" aria-hidden />
                      )}
                      <span>{vehicleLabel}</span>
                    </span>
                  )}
                </div>
              )}

              <p className="font-mono text-xs text-ash">
                {kindLabel}, {formatInZone(n.starts_at, "WIB")}
              </p>

              {n.kind === "join_request_received" && (
                <JoinRequestNotificationActions notification={n} />
              )}

              {isApprovedActive && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Link
                    href={`/navigate?session=${n.session_id}`}
                    className={cn(
                      btn,
                      "inline-flex items-center gap-1.5 border-signal bg-signal font-semibold text-obsidian hover:opacity-90",
                    )}
                  >
                    <Navigation size={14} aria-hidden />
                    <span>{t("navigateNow")}</span>
                  </Link>
                  <Link
                    href={`/sessions/joined/${n.session_id}`}
                    className={cn(btn, "inline-flex items-center border-line bg-obsidian text-bone hover:border-bone")}
                  >
                    {t("openSession")}
                  </Link>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

