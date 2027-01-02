import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PhotoSlot } from "@/components/PhotoSlot";
import { DataRow, SectionHeader, TechLabel } from "@/components/ui";
import { DefaultVehicleButton } from "@/features/garage/DefaultVehicleButton";
import { DeleteModButton, DeleteVehicleButton, ModificationForm } from "@/features/garage/forms";
import { SpecSourceLabel } from "@/features/garage/SpecSourceLabel";
import { createClient } from "@/lib/supabase/server";
export default async function VehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("garage");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: v } = await supabase.from("vehicles").select("*").eq("id", id).maybeSingle();
  if (!v) notFound();
  const { data: mods } = await supabase.from("vehicle_modifications").select("id, category, title, details, spec_source").eq("vehicle_id", id).order("created_at");
  const { data: signed } = await supabase.storage.from("vehicle-photos").createSignedUrl(v.cover_photo_path, 3600);
  const owner = v.owner_id === user.id;
  const rows: [string, string][] = [];
  if (v.displacement_cc) rows.push([t("displacement"), String(v.displacement_cc)]);
  if (v.engine_config) rows.push([t("engine"), t(`opt.${v.engine_config}`)]);
  if (v.aspiration) rows.push([t("aspiration"), t(`opt.${v.aspiration}`)]);
  if (v.transmission) rows.push([t("transmission"), t(`opt.${v.transmission}`)]);
  if (v.drivetrain) rows.push([t("drivetrain"), t(`opt.${v.drivetrain}`)]);
  if (v.hp) rows.push([t("hp"), String(v.hp)]);
  if (v.torque_nm) rows.push([t("torque"), String(v.torque_nm)]);
  if (v.weight_kg) rows.push([t("weight"), String(v.weight_kg)]);
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 md:p-8">
      <Link href="/profile/garage" className="text-sm text-ash underline">{t("back")}</Link>
      <PhotoSlot alt={t("photo.alt", { make: v.make, model: v.model, year: v.year })} src={signed?.signedUrl} className="aspect-[4/3] w-full" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionHeader>{v.make} {v.model}</SectionHeader>
          <TechLabel>{t(`opt.${v.kind}`)} · {v.year}</TechLabel>
        </div>
        {owner && <DefaultVehicleButton id={id} isDefault={Boolean(v.is_default)} />}
      </div>
      <section>
        <div className="mb-2 flex items-center gap-2"><TechLabel>{t("source")}</TechLabel><SpecSourceLabel source={v.spec_source} /></div>
        {rows.map(([k, val]) => <DataRow key={k} k={k} v={val} />)}
      </section>
      <section className="space-y-3">
        <h2 className="font-display text-2xl">{t("mods")}</h2>
        {(mods ?? []).map((m) => (
          <div key={m.id} className="border-b border-line pb-3">
            <div className="flex items-center justify-between gap-2"><TechLabel>{t(`opt.${m.category}`)}</TechLabel><SpecSourceLabel source={m.spec_source} /></div>
            <div className="mt-1">{m.title}</div>
            {m.details && <p className="text-sm text-ash">{m.details}</p>}
            {owner && <DeleteModButton id={m.id} vehicleId={id} />}
          </div>))}
        {owner && <ModificationForm vehicleId={id} />}
      </section>
      {owner && (
        <div className="flex flex-wrap gap-3">
          <Link href={`/profile/garage/${id}/edit`} className="inline-flex min-h-11 items-center border border-line px-4 text-sm">{t("edit")}</Link>
          <DeleteVehicleButton id={id} />
        </div>)}
    </div>
  );
}
