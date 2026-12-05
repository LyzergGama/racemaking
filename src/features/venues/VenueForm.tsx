"use client";
import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { AreaField, Section, SelectField, TextField } from "@/features/sessions/controls";
import { createVenue, updateVenue, type VenueFormState } from "./actions";
import { DISCIPLINES, VENUE_TYPES } from "./model";
import type { VenueDetail } from "./queries";
import { LIMITS } from "./schema";

type Props = { mode: "create" } | { mode: "edit"; venue: VenueDetail };
export function VenueForm(props: Props) {
  const t = useTranslations(); const f = useTranslations("admin.venues.form");
  const v = props.mode === "edit" ? props.venue : null;
  const [state, action, pending] = useActionState(props.mode === "edit" ? updateVenue : createVenue, {} as VenueFormState);
  const err = (field: string) => (state.error && state.field === field ? (t.has(state.error) ? t(state.error) : t("admin.venues.err.fix")) : undefined);
  return (
    <form action={action} className="space-y-4" noValidate>
      {v && <input type="hidden" name="id" value={v.id} />}
      {state.error && !state.field && <p role="alert" className="border border-signal p-3 text-sm">{t.has(state.error) ? t(state.error) : t("auth.generic")}</p>}
      <Section title={f("name")}>
        <TextField id="name" label={f("name")} defaultValue={v?.name ?? ""} maxLength={LIMITS.name} required error={err("name")} />
        <AreaField id="altNames" label={f("altNames")} hint={f("altNamesHint")} defaultValue={v?.alternative_names.join("\n") ?? ""} error={err("altNames")} />
        <AreaField id="description" label={f("description")} defaultValue={v?.description ?? ""} maxLength={LIMITS.description} error={err("description")} />
        <SelectField id="venueType" label={f("type")} defaultValue={v?.venue_type ?? ""} error={err("venueType")}>
          <option value="">{f("typeNone")}</option>
          {VENUE_TYPES.map((x) => <option key={x} value={x}>{t(`admin.venues.type.${x}`)}</option>)}
        </SelectField>
      </Section>
      <Section title={f("disciplines")}>
        <fieldset className="grid gap-1 sm:grid-cols-2">
          <legend className="sr-only">{f("disciplines")}</legend>
          {DISCIPLINES.map((d) => (
            <label key={d} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="disciplines" value={d} defaultChecked={v?.disciplines.includes(d) ?? false} />{t(`admin.venues.discipline.${d}`)}
            </label>
          ))}
        </fieldset>
        {err("disciplines") && <p className="text-xs text-signal">{err("disciplines")}</p>}
      </Section>
      <Section title={t("admin.venues.detail.info")}>
        <TextField id="country" label={f("country")} defaultValue={v?.country ?? ""} maxLength={2} error={err("country")} />
        <TextField id="province" label={f("province")} defaultValue={v?.province ?? ""} maxLength={LIMITS.place} error={err("province")} />
        <TextField id="city" label={f("city")} defaultValue={v?.city ?? ""} maxLength={LIMITS.place} error={err("city")} />
        <TextField id="address" label={f("address")} defaultValue={v?.address ?? ""} maxLength={LIMITS.address} error={err("address")} />
      </Section>
      <Section title={t("admin.venues.detail.reference")}>
        <p className="text-xs text-ash">{t("admin.venues.detail.referenceNote")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id="lat" label={f("lat")} inputMode="decimal" defaultValue={v?.reference_lat ?? ""} error={err("lat")} hint={f("coordHint")} />
          <TextField id="lng" label={f("lng")} inputMode="decimal" defaultValue={v?.reference_lng ?? ""} error={err("lng")} />
        </div>
      </Section>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>{pending ? t("admin.venues.act.working") : v ? f("save") : f("create")}</Button>
        <Link href={v ? `/admin/venues/${v.id}` : "/admin/venues"} className="inline-flex min-h-11 items-center border border-line px-4 font-display text-lg tracking-wide">{f("cancel")}</Link>
      </div>
    </form>
  );
}
