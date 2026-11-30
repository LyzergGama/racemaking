import { getTranslations } from "next-intl/server";
import { ResetForm } from "@/features/auth/forms";
export default async function Page() {
  const t = await getTranslations("auth");
  return (<><h1 className="font-display text-4xl">{t("reset")}</h1><ResetForm /></>);
}
