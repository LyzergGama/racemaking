"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { AreaField, TextField } from "@/features/sessions/controls";
import { createSessionVenue } from "./authorization-actions";
import { COMPETE_CATEGORIES, type SessionAuthorization } from "./authorization";
import type { VenueFormState } from "./actions";

const btn = "inline-flex min-h-11 items-center justify-center border px-4 font-display text-lg tracking-wide disabled:opacity-40";
const msg = (t: (k: string) => string, has: (k: string) => boolean, key?: string) => (key && has(key) ? t(key) : t("auth.generic"));

/** Session authorization (M1) for one catalogue venue. It is a separate decision from catalogue approval and is only offered once the catalogue is ready. */
export function SessionAuthorizationPanel({ venueId, data, archived }: { venueId: string; data: SessionAuthorization; archived: boolean }) {
  const t = useTranslations(); const a = useTranslations("admin.venues.authorization");
  const [state, action, pending] = useActionState(createSessionVenue, {} as VenueFormState);
  const err = (f: string) => (state.field === f && state.error ? msg(t, t.has, state.error) : undefined);
  const auth = data.authorization;

  return (
    <div className="space-y-3">
      <p role="note" className="border border-line p-3 text-xs text-ash">{a("rule")}</p>
      {auth ? (
        <div className="space-y-3">
          <p data-testid="authorization-status" className="font-display text-xl">{a(`status.${auth.verification_status}`)}</p>
          <p className="text-sm">{auth.operator_name} · {auth.province} · {auth.permitted_event_types.map((c) => t(`discovery.category.${c}`)).join(", ")}</p>
          <h3 className="font-mono text-xs uppercase tracking-widest text-ash">{a("options")}</h3>
          {data.eligible_options.length === 0 ? <p role="status" className="border border-signal p-3 text-sm">{a("noOptions")}</p> : (
            <ul data-testid="eligible-options" className="space-y-1 text-sm">{data.eligible_options.map((o) => <li key={`${o.category}:${o.track_id}`}>{t(`discovery.category.${o.category}`)} · {o.track_name}</li>)}</ul>)}
          {data.tracks.some((k) => Object.values(k.problems).some((p) => p)) && (
            <ul className="space-y-1 font-mono text-[11px] text-ash">{data.tracks.flatMap((k) => COMPETE_CATEGORIES.filter((c) => k.problems[c]).map((c) => <li key={`${k.id}:${c}`}>{k.name} · {t(`discovery.category.${c}`)}: {k.problems[c]}</li>))}</ul>)}
        </div>
      ) : archived ? <p className="text-sm text-ash">{a("archived")}</p> : !data.venue_ready || !data.boundary_ready ? (
        <ul role="status" className="space-y-1 border border-line p-3 text-sm">
          {!data.venue_ready && <li>{a("needVenue")}</li>}
          {!data.boundary_ready && <li>{a("needBoundary")}</li>}
        </ul>
      ) : (
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={venueId} />
          {state.error && !state.field && <p role="alert" className="border border-signal p-3 text-sm">{msg(t, t.has, state.error)}</p>}
          <TextField id="operator" label={a("operator")} maxLength={120} required error={err("operator")} />
          <TextField id="contact" label={a("contact")} maxLength={200} error={err("contact")} />
          <AreaField id="evidence" label={a("evidence")} hint={a("evidenceHint")} maxLength={500} required error={err("evidence")} />
          <TextField id="province" label={a("province")} hint={a("provinceHint")} maxLength={80} error={err("province")} />
          <fieldset className="space-y-1">
            <legend className="font-mono text-xs uppercase tracking-widest text-ash">{a("categories")}</legend>
            {COMPETE_CATEGORIES.map((c) => (
              <label key={c} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="categories" value={c} className="h-4 w-4" />{t(`discovery.category.${c}`)}</label>))}
            {err("categories") && <p className="text-xs text-signal">{err("categories")}</p>}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <TextField id="lat" label={a("lat")} inputMode="decimal" error={err("lat")} />
            <TextField id="lng" label={a("lng")} inputMode="decimal" error={err("lng")} />
          </div>
          <p className="text-xs text-ash">{a("locationHint")}</p>
          <AreaField id="note" label={a("note")} maxLength={500} error={err("note")} />
          {state.ok && <p role="status" className="border border-acid p-3 text-sm">{a("done")}</p>}
          <button type="submit" disabled={pending} className={cn(btn, "border-acid text-acid")}>{pending ? t("admin.venues.act.working") : a("submit")}</button>
        </form>
      )}
    </div>
  );
}
