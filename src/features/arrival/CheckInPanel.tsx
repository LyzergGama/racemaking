"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { btn } from "@/features/participation/JoinControls";
import { cn } from "@/lib/cn";
import { checkInGps } from "./actions";
import { Deadline } from "./Deadline";
import { readPositionOnce } from "./location";
import type { MyCheckIn } from "./model";

/** Rider check-in. Location is requested only by pressing the button, once per press. */
export function CheckInPanel({ sessionId, data }: { sessionId: string; data: MyCheckIn }) {
  const t = useTranslations();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function checkIn() {
    setBusy(true); setMessage(null);
    try {
      const reading = await readPositionOnce();
      if (!reading.ok) return setMessage(`arrival.location.${reading.reason}`);
      const r = await checkInGps(sessionId, reading.lat, reading.lng, reading.accuracy);
      setMessage(r.error ?? `arrival.result.${r.result}`);
    } catch {
      setMessage("arrival.err.generic");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={t("arrival.title")} className="space-y-3 border border-line p-3">
      <h2 className="font-display text-2xl">{t("arrival.title")}</h2>
      {data.verified ? (
        <p role="status" className="border border-signal p-3 text-sm">{t(data.method === "manual" ? "arrival.verifiedManual" : "arrival.verifiedGps")}</p>
      ) : !data.opened ? (
        <p className="text-sm text-ash">{t("arrival.notOpenYet")}</p>
      ) : (
        <>
          {data.deadline && <Deadline deadline={data.deadline} serverNow={data.server_now} />}
          <p className="text-xs text-ash">{t("arrival.leaveFinal")}</p>
          {data.has_meeting_point ? (
            <>
              <p className="text-sm text-ash">{t("arrival.consent", { radius: data.radius_m ?? 100 })}</p>
              <button type="button" onClick={checkIn} disabled={busy} className={cn(btn, "w-full border-signal bg-signal text-obsidian")}>{t(busy ? "arrival.locating" : "arrival.checkIn")}</button>
              <p className="text-xs text-ash">{t("arrival.fallback")}</p>
            </>
          ) : <p className="border border-line p-3 text-sm">{t("arrival.manualOnly")}</p>}
        </>
      )}
      {message && !data.verified && <p role="alert" className="border border-signal p-3 text-sm">{t(message)}</p>}
    </section>
  );
}
