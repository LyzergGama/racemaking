import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { groupOf, type SessionCategory, type SessionKind, type SessionStatus } from "./lifecycle";
import { getSessionVisualIdentity, type SessionAvailabilityState } from "./visualIdentity";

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

export function SessionStatusBadge({
  status,
  registrationClosed = false,
}: {
  status: SessionStatus;
  registrationClosed?: boolean;
}) {
  const t = useTranslations("sessions.status");
  const live = (status === "open" && !registrationClosed) || status === "in_progress";
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className={cn(chip, tone[status])}>
        {live && (
          <span
            className={cn("rm-status-pulse h-1.5 w-1.5", status === "in_progress" ? "bg-signal" : "bg-acid")}
            aria-hidden
          />
        )}
        {t(status)}
      </span>
      {registrationClosed && (status === "open" || status === "full") && (
        <span className={cn(chip, "border-signal/70 bg-obsidian text-signal")}>
          <Lock size={10} aria-hidden />
          {t("registrationClosed")}
        </span>
      )}
    </span>
  );
}

/** Separate availability pill (never overrides the session type color — ADR 0023 D7). */
export function SessionAvailabilityBadge({ state }: { state: SessionAvailabilityState }) {
  const t = useTranslations("sessions.availability");
  const styleMap: Record<SessionAvailabilityState, string> = {
    open: "border-acid/75 bg-acid/10 text-acid",
    full: "border-signal/80 bg-signal/10 text-signal",
    closed: "border-ash/60 bg-obsidian text-ash",
    frozen: "border-signal/80 bg-obsidian text-signal",
    upcoming: "border-line bg-obsidian text-ash",
  };
  return (
    <span className={cn(chip, styleMap[state])}>
      {state === "open" && <span className="rm-status-pulse h-1.5 w-1.5 bg-acid" aria-hidden />}
      {(state === "closed" || state === "frozen") && <Lock size={10} aria-hidden />}
      {t(state)}
    </span>
  );
}

/** RIDE / RACE group, then the centralized 9-kind Lucide icon + semantic color badge. Color is never the only cue. */
export function CategoryChips({
  category,
  sessionKind,
  paymentStatus,
}: {
  category: SessionCategory;
  sessionKind?: SessionKind | null;
  paymentStatus?: "coming_soon" | null;
}) {
  const t = useTranslations();
  const g = groupOf(category);
  const visual = getSessionVisualIdentity(sessionKind, category);
  const Icon = visual.Icon;
  const label =
    sessionKind && t.has(`sessions.kind.${sessionKind}`)
      ? t(`sessions.kind.${sessionKind}`)
      : t(`discovery.category.${category}`);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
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
      <span
        className="inline-flex items-center gap-1.5 border bg-obsidian/95 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-bone"
        style={{
          borderColor: visual.hex,
        }}
        data-session-kind={visual.kind}
      >
        <Icon size={12} strokeWidth={2.25} style={{ color: visual.hex }} aria-hidden />
        <span>{label}</span>
      </span>
      {paymentStatus === "coming_soon" && (
        <span className="inline-flex items-center border border-signal/70 bg-obsidian px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-signal">
          {t("sessions.premium.paymentComingSoonShort")}
        </span>
      )}
    </span>
  );
}
