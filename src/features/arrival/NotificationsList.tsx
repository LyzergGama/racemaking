"use client";
import { useTranslations } from "next-intl";
import { EmptyState, StatusPill } from "@/components/ui";
import { btn } from "@/features/participation/JoinControls";
import { cn } from "@/lib/cn";
import { formatInZone } from "@/lib/time/zones";
import { markNotificationsRead } from "./actions";
import type { SessionNotification } from "./model";

export function NotificationsList({ items }: { items: SessionNotification[] }) {
  const t = useTranslations("arrival.notifications");
  const c = useTranslations("discovery.category");
  if (items.length === 0) return <EmptyState title={t("empty")} hint={t("emptyHint")} />;
  return (
    <div className="space-y-3">
      {items.some((n) => !n.read_at) && <form action={markNotificationsRead}><button type="submit" className={cn(btn, "border-line text-bone")}>{t("markRead")}</button></form>}
      <ul className="space-y-2">
        {items.map((n) => {
          const distM = typeof n.metadata?.distance_m === "number" ? Math.round(n.metadata.distance_m) : null;
          const distText = distM !== null ? (distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`) : "—";
          const participantName = n.metadata?.participant_name ?? "Peserta";
          const body =
            n.kind === "arrival_extended" && n.new_deadline
              ? t("extended", { time: formatInZone(n.new_deadline, "WIB") })
              : n.kind === "participant_off_route"
                ? t("participantOffRoute", { name: participantName, dist: distText })
                : n.kind === "participant_behind"
                  ? t("participantBehind", { name: participantName, dist: distText })
                  : t("removed");
          return (
            <li key={n.notification_id} className="space-y-1 border border-line bg-graphite p-3">
              {!n.read_at && <StatusPill>{t("new")}</StatusPill>}
              <p className="text-sm">{body}</p>
              <p className="font-mono text-xs text-ash">{c.has(n.session_category) ? c(n.session_category) : n.session_category}, {formatInZone(n.starts_at, "WIB")}</p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
