import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { groupOf, type SessionCategory, type SessionStatus } from "./lifecycle";

const tone: Record<SessionStatus, string> = {
  draft: "border-line bg-obsidian/60 text-ash",
  published: "border-acid/85 bg-acid/10 text-acid",
  open: "border-acid/85 bg-acid/10 text-acid",
  full: "border-signal/85 bg-signal/10 text-signal",
  in_progress: "border-signal bg-signal/15 text-signal",
  completed: "border-line bg-obsidian/70 text-bone",
  cancelled: "border-signal/80 bg-obsidian/60 text-signal line-through decoration-1",
  expired: "border-line bg-obsidian/60 text-ash",
};

const chip = "inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em]";

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const t = useTranslations("sessions.status");
  const live = status === "open" || status === "in_progress";
  return (
    <span className={cn(chip, tone[status])}>
      {live && (
        <span
          className={cn("rm-status-pulse h-1.5 w-1.5", status === "in_progress" ? "bg-signal" : "bg-acid")}
          aria-hidden
        />
      )}
      {t(status)}
    </span>
  );
}

/** RIDE / COMPETE group, then the category. Color is never the only cue: the word is always printed. */
export function CategoryChips({ category }: { category: SessionCategory }) {
  const t = useTranslations();
  const g = groupOf(category);
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={cn(
          chip,
          "rm-chamfer-sm font-semibold",
          g === "compete"
            ? "border-signal bg-signal text-obsidian"
            : "border-acid bg-acid text-obsidian",
        )}
      >
        {t(`sessions.group.${g}`)}
      </span>
      <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ash">
        {t(`discovery.category.${category}`)}
      </span>
    </span>
  );
}
