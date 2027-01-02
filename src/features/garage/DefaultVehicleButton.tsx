"use client";

import { useActionState } from "react";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { setDefaultVehicle, type FormState } from "./actions";

export function DefaultVehicleButton({
  id,
  isDefault,
}: {
  id: string;
  isDefault: boolean;
}) {
  const t = useTranslations();
  const [state, action, pending] = useActionState<FormState, FormData>(setDefaultVehicle, {});

  if (isDefault) {
    return (
      <span className="inline-flex min-h-11 items-center gap-1.5 border border-acid bg-acid/15 px-3 font-mono text-xs font-semibold uppercase tracking-wider text-acid">
        <Star size={14} aria-hidden />
        <span>{t("garage.defaultBadge")}</span>
      </span>
    );
  }

  return (
    <form action={action} className="inline-flex flex-col gap-1">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        className="rm-press inline-flex min-h-11 cursor-pointer items-center gap-1.5 border border-acid px-4 font-mono text-xs uppercase tracking-wider text-acid hover:bg-acid hover:text-obsidian disabled:opacity-40"
      >
        <Star size={14} aria-hidden />
        <span>{pending ? t("garage.settingDefault") : t("garage.setDefault")}</span>
      </button>
      {state.error && (
        <p role="alert" className="text-xs text-signal">
          {t(state.error)}
        </p>
      )}
    </form>
  );
}
