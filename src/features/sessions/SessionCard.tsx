import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatInZone } from "@/lib/time/zones";
import { cn } from "@/lib/cn";
import { CategoryChips, SessionStatusBadge } from "./StatusBadge";
import { editScope, groupOf } from "./lifecycle";
import { getSessionVisualIdentity } from "./visualIdentity";
import type { SessionListItem } from "./queries";

const act = "rm-press inline-flex min-h-11 items-center border px-4 font-display text-lg tracking-[0.06em]";

export function SessionCard({ s }: { s: SessionListItem }) {
  const t = useTranslations("sessions");
  const isCompete = groupOf(s.category) === "compete";
  const visual = getSessionVisualIdentity(s.session_kind, s.category);
  const place = s.venue
    ? `${s.venue.name} · ${s.venue.province}`
    : isCompete
      ? t("venueUnavailable")
      : (s.area_label ?? t("areaNone"));
  return (
    <li
      className="rm-hud-panel border-l-4 p-4 transition-colors hover:border-ash/70"
      style={{ borderLeftColor: visual.hex }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CategoryChips category={s.category} sessionKind={s.session_kind} paymentStatus={s.payment_status} />
        <SessionStatusBadge status={s.status} registrationClosed={s.registration_closed} />
      </div>
      <h2 className="mt-2.5 break-words font-display text-3xl leading-none tracking-[0.05em] text-bone">
        <Link href={`/sessions/${s.id}`} className="transition-colors hover:text-signal">
          {s.title}
        </Link>
      </h2>
      <dl className="mt-3 grid gap-1.5 border-y border-line/70 py-2.5 font-mono text-xs text-ash sm:grid-cols-2">
        <div>
          <dt className="sr-only">{t("detail.start")}</dt>
          <dd className="tabular-nums text-bone">{formatInZone(s.starts_at, "WIB")}</dd>
        </div>
        <div>
          <dt className="sr-only">{t("detail.location")}</dt>
          <dd className="break-words">{place}</dd>
        </div>
        <div>
          <dt className="sr-only">{t("detail.capacityLabel")}</dt>
          <dd className="tabular-nums">{t("capacity", { n: s.capacity })}</dd>
        </div>
      </dl>
      <div className="mt-3.5 flex flex-wrap gap-2">
        <Link
          href={`/sessions/${s.id}`}
          className={cn(
            act,
            "rm-chamfer-sm border-signal bg-signal text-obsidian hover:bg-signal/90 hover:rm-glow-signal",
          )}
        >
          {t("open")}
        </Link>
        {editScope(s.status) !== "none" && (
          <Link
            href={`/sessions/${s.id}/edit`}
            className={cn(act, "border-line bg-obsidian/70 text-bone hover:border-signal")}
          >
            {t("act.edit")}
          </Link>
        )}
      </div>
    </li>
  );
}
