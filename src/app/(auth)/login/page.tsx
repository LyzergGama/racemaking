import { getTranslations } from "next-intl/server";
import { LoginForm } from "@/features/auth/forms";
export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const t = await getTranslations("auth"); const { error } = await searchParams;
  return (<><h1 className="font-display text-4xl">{t("login")}</h1><LoginForm callbackError={error === "callback"} /></>);
}
