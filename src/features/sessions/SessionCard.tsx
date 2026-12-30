import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatInZone } from "@/lib/time/zones";
import { cn } from "@/lib/cn";
import { CategoryChips, SessionStatusBadge } from "./StatusBadge";
import { editScope, groupOf } from "./lifecycle";
import type { SessionListItem } from "./queries";
const act = "rm-press inline-flex min-h-11 items-center border px-4 font-display text-lg tracking-wide";
export function SessionCard({ s }: { s: SessionListItem }) {
  const t = useTranslations("sessions");
  const place = s.venue ? `${s.venue.name} · ${s.venue.province}` : groupOf(s.category) === "compete" ? t("venueUnavailable") : (s.area_label ?? t("areaNone"));
  return (
    <li className={cn("border border-line border-l-4 bg-graphite p-4 transition-colors hover:border-ash/60", groupOf(s.category) === "compete" ? "border-l-signal" : "border-l-acid")}>
      <div className="flex flex-wrap items-center justify-between gap-2"><CategoryChips category={s.category} /><SessionStatusBadge status={s.status} /></div>
      <h2 className="mt-2 break-words font-display text-3xl leading-none tracking-wide">
        <Link href={`/sessions/${s.id}`} className="transition-colors hover:text-signal">{s.title}</Link>
      </h2>
      <dl className="mt-3 grid gap-1.5 font-mono text-xs text-ash sm:grid-cols-2">
        <div><dt className="sr-only">{t("detail.start")}</dt><dd className="tabular-nums">{formatInZone(s.starts_at, "WIB")}</dd></div>
        <div><dt className="sr-only">{t("detail.location")}</dt><dd className="break-words">{place}</dd></div>
        <div><dt className="sr-only">{t("detail.capacityLabel")}</dt><dd className="tabular-nums">{t("capacity", { n: s.capacity })}</dd></div>
      </dl>
      <div className="mt-3.5 flex flex-wrap gap-2">
        <Link href={`/sessions/${s.id}`} className={cn(act, "border-signal bg-obsidian/60 text-signal hover:bg-signal hover:text-obsidian")}>{t("open")}</Link>
        {editScope(s.status) !== "none" && <Link href={`/sessions/${s.id}/edit`} className={cn(act, "border-line bg-obsidian/40 text-bone hover:border-ash")}>{t("act.edit")}</Link>}
      </div>
    </li>
  );
}
