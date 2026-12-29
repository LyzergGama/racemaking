"use client";

import { MapPinOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import type { LocationFailureReason } from "./discovery/location";

/**
 * Shared fail-closed location-required view used identically on MAP and SESSIONS Nearby tab (ADR 0018).
 * Shown whenever foreground device GPS is denied, unavailable, timed out, unsupported, or insecure.
 * Zero discovery RPC calls occur while this state is active.
 */
export function LocationRequiredNotice({ reason, onRetry }: { reason: LocationFailureReason; onRetry: () => void }) {
  const t = useTranslations("discovery.locationRequired");
  return (
    <div role="alert" className="space-y-3 border border-signal bg-graphite p-4">
      <div className="flex items-center gap-2 text-signal">
        <MapPinOff size={18} aria-hidden />
        <p className="font-display text-2xl tracking-wide text-bone">{t("title")}</p>
      </div>
      <p className="text-sm text-bone">{t(reason)}</p>
      <p className="text-xs text-ash">{t("privacy")}</p>
      <Button type="button" onClick={onRetry}>{t("retry")}</Button>
    </div>
  );
}

export function LocatingNotice() {
  const t = useTranslations("discovery");
  return (
    <div role="status" className="space-y-1 border border-line bg-graphite p-4">
      <p className="font-mono text-xs uppercase tracking-widest text-acid">{t("locating")}</p>
      <p className="text-xs text-ash">{t("locatingHint")}</p>
    </div>
  );
}
