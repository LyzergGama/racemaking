"use client";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field, TechLabel } from "@/components/ui";
import { ASPIRATIONS, KINDS, MOD_CATEGORIES, OPTIONS, OWNER_SPEC_SOURCES, type Kind } from "@/lib/vehicle-options";
import { addModification, createVehicle, deleteModification, deleteVehicle, updateVehicle, type FormState } from "./actions";

const sel = "mt-1 min-h-11 w-full border border-line bg-graphite px-3 text-sm";
function Select({ label, name, options, value }: { label: string; name: string; options: readonly string[]; value?: string | null }) {
  const t = useTranslations();
  return (
    <label className="block"><TechLabel>{label}</TechLabel>
      <select name={name} defaultValue={value ?? ""} className={sel}>
        <option value="">{t("garage.choose")}</option>
        {options.map((o) => <option key={o} value={o}>{t(`garage.opt.${o}`)}</option>)}
      </select></label>
  );
}
function Msg({ state }: { state: FormState }) {
  const t = useTranslations();
  return state.error ? <p role="alert" className="border border-signal p-3 text-sm">{t(state.error)}</p> : null;
}
export type VehicleValues = {
  id: string; kind: Kind; make: string; model: string; year: number; displacement_cc: number | null; engine_config: string | null;
  aspiration: string | null; transmission: string | null; drivetrain: string | null; hp: number | null; torque_nm: number | null;
  weight_kg: number | null; spec_source: string;
};
export function VehicleForm({ vehicle }: { vehicle?: VehicleValues }) {
  const t = useTranslations("garage");
  const [state, action, pending] = useActionState(vehicle ? updateVehicle : createVehicle, {} as FormState);
  const [kind, setKind] = useState<Kind>(vehicle?.kind ?? "car");
  const o = OPTIONS[kind];
  const num = (v?: number | null) => (v == null ? "" : String(v));
  return (
    <form action={action} className="space-y-4">
      {vehicle && <input type="hidden" name="id" value={vehicle.id} />}
      <fieldset className="flex gap-2" disabled={Boolean(vehicle)}>
        <legend className="mb-1"><TechLabel>{t("kind")}</TechLabel></legend>
        {KINDS.map((k) => (
          <label key={k} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center border px-3 ${kind === k ? "border-signal text-signal" : "border-line text-ash"}`}>
            <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />{t(`opt.${k}`)}
          </label>
        ))}
      </fieldset>
      <Field label={t("make")} name="make" defaultValue={vehicle?.make} maxLength={40} required />
      <Field label={t("model")} name="model" defaultValue={vehicle?.model} maxLength={60} required />
      <Field label={t("year")} name="year" type="number" inputMode="numeric" defaultValue={num(vehicle?.year)} required />
      <Field label={t("displacement")} name="displacement_cc" type="number" inputMode="numeric" defaultValue={num(vehicle?.displacement_cc)} />
      <Select key={`e${kind}`} label={t("engine")} name="engine_config" options={o.engine} value={vehicle?.kind === kind ? vehicle.engine_config : null} />
      <Select label={t("aspiration")} name="aspiration" options={ASPIRATIONS} value={vehicle?.aspiration} />
      <Select key={`t${kind}`} label={t("transmission")} name="transmission" options={o.transmission} value={vehicle?.kind === kind ? vehicle.transmission : null} />
      <Select key={`d${kind}`} label={t("drivetrain")} name="drivetrain" options={o.drivetrain} value={vehicle?.kind === kind ? vehicle.drivetrain : null} />
      <Field label={t("hp")} name="hp" type="number" inputMode="numeric" defaultValue={num(vehicle?.hp)} />
      <Field label={t("torque")} name="torque_nm" type="number" inputMode="numeric" defaultValue={num(vehicle?.torque_nm)} />
      <Field label={t("weight")} name="weight_kg" type="number" inputMode="numeric" defaultValue={num(vehicle?.weight_kg)} />
      <label className="block"><TechLabel>{t("sourceLabel")}</TechLabel>
        <select name="spec_source" defaultValue={vehicle?.spec_source === "manufacturer" ? "manufacturer" : "owner_reported"} className={sel}>
          {OWNER_SPEC_SOURCES.map((s) => <option key={s} value={s}>{t(`source.${s}`)}</option>)}
        </select></label>
      <Field label={t("photo.label")} name="photo" type="file" accept="image/jpeg,image/png,image/webp" required={!vehicle} />
      <TechLabel>{t("photo.hint")}</TechLabel>
      <Msg state={state} />
      <Button disabled={pending}>{t("save")}</Button>
    </form>
  );
}
export function ModificationForm({ vehicleId }: { vehicleId: string }) {
  const t = useTranslations("garage");
  const [state, action, pending] = useActionState(addModification, {} as FormState);
  return (
    <form action={action} className="space-y-3 border border-line p-4">
      <input type="hidden" name="vehicle_id" value={vehicleId} />
      <TechLabel>{t("addMod")}</TechLabel>
      <Select label={t("modCategory")} name="category" options={MOD_CATEGORIES} />
      <Field label={t("modTitle")} name="title" maxLength={80} required />
      <Field label={t("modDetails")} name="details" maxLength={500} />
      <label className="block"><TechLabel>{t("sourceLabel")}</TechLabel>
        <select name="spec_source" defaultValue="owner_reported" className={sel}>
          {OWNER_SPEC_SOURCES.map((s) => <option key={s} value={s}>{t(`source.${s}`)}</option>)}
        </select></label>
      <Msg state={state} />
      <Button disabled={pending}>{t("addMod")}</Button>
    </form>
  );
}
export function DeleteVehicleButton({ id }: { id: string }) {
  const t = useTranslations("garage");
  return <form action={deleteVehicle}><input type="hidden" name="id" value={id} /><button className="min-h-11 border border-line px-4 text-sm text-ash">{t("delete")}</button></form>;
}
export function DeleteModButton({ id, vehicleId }: { id: string; vehicleId: string }) {
  const t = useTranslations("garage");
  return <form action={deleteModification}><input type="hidden" name="id" value={id} /><input type="hidden" name="vehicle_id" value={vehicleId} /><button className="min-h-11 px-2 text-sm text-ash underline">{t("removeMod")}</button></form>;
}
