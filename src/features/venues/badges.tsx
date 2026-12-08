import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import type { VenueLifecycle, VenueVerification } from "./model";
const chip = "border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-widest";
const lifeTone: Record<VenueLifecycle, string> = {
  draft: "border-line text-ash", under_review: "border-signal text-signal", approved: "border-acid text-acid",
  rejected: "border-signal text-signal line-through decoration-1", suspended: "border-signal bg-signal text-obsidian", archived: "border-line text-ash line-through decoration-1",
};
const verTone: Record<VenueVerification, string> = { unverified: "border-line text-ash", partially_verified: "border-signal text-signal", verified: "border-acid text-acid" };
/** Status is always printed as a word; colour is never the only cue. */
export function LifecycleBadge({ status }: { status: VenueLifecycle }) {
  const t = useTranslations("admin.venues.lifecycle");
  return <span className={cn(chip, lifeTone[status])}>{t(status)}</span>;
}
export function VerificationStatusBadge({ status }: { status: VenueVerification }) {
  const t = useTranslations("admin.venues.verification");
  return <span className={cn(chip, verTone[status])}>{t(status)}</span>;
}
