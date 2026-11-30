import { getTranslations } from "next-intl/server";
import { RegisterForm } from "@/features/auth/forms";
export default async function Page() {
  const t = await getTranslations("auth");
  return (<><h1 className="font-display text-4xl">{t("register")}</h1><RegisterForm /></>);
}
