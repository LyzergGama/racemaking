import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { groupOf, type SessionCategory, type SessionStatus } from "./lifecycle";
const tone: Record<SessionStatus, string> = {
  draft: "border-line text-ash", published: "border-acid text-acid", open: "border-acid text-acid", full: "border-signal text-signal",
  in_progress: "border-signal text-signal", completed: "border-line text-bone", cancelled: "border-signal text-signal line-through decoration-1", expired: "border-line text-ash",
};
const chip = "border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest";
export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const t = useTranslations("sessions.status");
  return <span className={cn(chip, tone[status])}>{t(status)}</span>;
}
/** RIDE / COMPETE group, then the category. Color is never the only cue: the word is always printed. */
export function CategoryChips({ category }: { category: SessionCategory }) {
  const t = useTranslations(); const g = groupOf(category);
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cn(chip, g === "compete" ? "border-signal bg-signal text-obsidian" : "border-acid bg-acid text-obsidian")}>{t(`sessions.group.${g}`)}</span>
      <span className="font-mono text-[11px] uppercase tracking-widest text-ash">{t(`discovery.category.${category}`)}</span>
    </span>
  );
}
