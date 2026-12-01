"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button, Field } from "@/components/ui";
import { deleteRoute, updateRoute, type FormState } from "./actions";
export function RouteMetaForm({ id, title, description }: { id: string; title: string; description: string | null }) {
  const t = useTranslations("routes"); const tt = useTranslations();
  const [s, action, pending] = useActionState(updateRoute, {} as FormState);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <Field label={t("fTitle")} name="title" defaultValue={title} maxLength={80} required />
      <Field label={t("fDescription")} name="description" defaultValue={description ?? ""} maxLength={500} />
      {s.error && <p role="alert" className="border border-signal p-3 text-sm">{tt(s.error)}</p>}
      {s.ok && <p role="status" className="border border-acid p-3 text-sm">{t("saved")}</p>}
      <Button disabled={pending}>{t("rename")}</Button>
    </form>
  );
}
export function DeleteRouteButton({ id }: { id: string }) {
  const t = useTranslations("routes");
  return <form action={deleteRoute}><input type="hidden" name="id" value={id} /><button className="min-h-11 border border-line px-4 text-sm text-ash">{t("delete")}</button></form>;
}
