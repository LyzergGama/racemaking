"use client";
import { useTranslations } from "next-intl";
import { formatInZone, localToUtc, ZONE_CODES, type ZoneCode } from "@/lib/time/zones";
import { SelectField, TextField } from "./controls";

export type Schedule = { tz: ZoneCode; startDate: string; startTime: string; endDate: string; endTime: string };
/** Local date/time inputs plus a live preview of the real instant in all three zones, so nothing is silently read as UTC. */
export function ScheduleFields({ value, onChange, errors }: { value: Schedule; onChange: (v: Schedule) => void; errors: Record<string, string | undefined> }) {
  const t = useTranslations("create"); const tt = useTranslations("tz"); const d = useTranslations("sessions.detail");
  const set = (k: keyof Schedule) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value } as Schedule);
  const start = localToUtc(value.startDate, value.startTime, value.tz);
  const end = localToUtc(value.endDate, value.endTime, value.tz);
  const line = (label: string, d: Date | null) => d && (
    <div>
      <span className="text-bone">{label}:</span> {ZONE_CODES.map((z) => formatInZone(d.toISOString(), z)).join(" · ")} <span className="text-ash">· {d.toISOString()}</span>
    </div>);
  return (
    <div className="space-y-3">
      <SelectField id="tz" label={t("fTimezone")} value={value.tz} onChange={set("tz")} error={errors.tz} hint={t("previewHint", { zone: value.tz })}>
        {ZONE_CODES.map((z) => <option key={z} value={z}>{tt(z)}</option>)}
      </SelectField>
      <div className="grid grid-cols-2 gap-3">
        <TextField id="startDate" type="date" label={t("fStartDate")} value={value.startDate} onChange={set("startDate")} error={errors.startDate} required />
        <TextField id="startTime" type="time" label={t("fStartTime")} value={value.startTime} onChange={set("startTime")} required />
        <TextField id="endDate" type="date" label={t("fEndDate")} value={value.endDate} onChange={set("endDate")} error={errors.endDate} required />
        <TextField id="endTime" type="time" label={t("fEndTime")} value={value.endTime} onChange={set("endTime")} required />
      </div>
      <output aria-live="polite" className="block border border-line p-3 font-mono text-[11px] leading-relaxed text-ash">
        <div className="mb-1 uppercase tracking-widest">{t("preview")}</div>
        {start || end ? <>{line(d("start"), start)}{line(d("end"), end)}</> : t("previewNone")}
      </output>
    </div>
  );
}
