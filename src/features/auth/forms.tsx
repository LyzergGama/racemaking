"use client";
import { useActionState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button, Field, TechLabel, VerificationBadge } from "@/components/ui";
import { REGIONS } from "@/lib/regions";
import { login, register, requestReset, updatePassword, updateProfile, logout, type FormState } from "./actions";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;
function useForm(action: Action) { return useActionState(action, {} as FormState); }
function Msg({ state, okKey }: { state: FormState; okKey: string }) {
  const t = useTranslations();
  if (state.error) return <p role="alert" className="border border-signal p-3 text-sm">{t(state.error)}</p>;
  if (state.ok) return <p role="status" className="border border-acid p-3 text-sm">{t(okKey)}</p>;
  return null;
}
const link = "text-signal underline-offset-4 hover:underline";

export function LoginForm({ callbackError }: { callbackError?: boolean }) {
  const t = useTranslations("auth"); const [s, act, pending] = useForm(login);
  return (
    <form action={act} className="space-y-4">
      {callbackError && <p role="alert" className="border border-signal p-3 text-sm">{t("callbackError")}</p>}
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      <Field label={t("password")} name="password" type="password" autoComplete="current-password" required />
      <Msg state={s} okKey="auth.generic" />
      <Button disabled={pending}>{t("login")}</Button>
      <p className="text-sm"><Link className={link} href="/reset">{t("forgot")}</Link> · <Link className={link} href="/register">{t("noAccount")}</Link></p>
    </form>
  );
}
export function RegisterForm() {
  const t = useTranslations("auth"); const [s, act, pending] = useForm(register);
  return (
    <form action={act} className="space-y-4">
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      <Field label={t("username")} name="username" autoComplete="username" required />
      <TechLabel>{t("hintUsername")}</TechLabel>
      <Field label={t("password")} name="password" type="password" autoComplete="new-password" required minLength={8} />
      <Msg state={s} okKey="auth.checkEmail" />
      <Button disabled={pending}>{t("registerAction")}</Button>
      <p className="text-sm"><Link className={link} href="/login">{t("haveAccount")}</Link></p>
    </form>
  );
}
export function ResetForm() {
  const t = useTranslations("auth"); const [s, act, pending] = useForm(requestReset);
  return (
    <form action={act} className="space-y-4">
      <Field label={t("email")} name="email" type="email" autoComplete="email" required />
      <Msg state={s} okKey="auth.resetSent" />
      <Button disabled={pending}>{t("resetAction")}</Button>
      <p className="text-sm"><Link className={link} href="/login">{t("haveAccount")}</Link></p>
    </form>
  );
}
export function NewPasswordForm() {
  const t = useTranslations("auth"); const [s, act, pending] = useForm(updatePassword);
  return (
    <form action={act} className="space-y-4">
      <Field label={t("newPassword")} name="password" type="password" autoComplete="new-password" required minLength={8} />
      <Msg state={s} okKey="auth.generic" />
      <Button disabled={pending}>{t("newPasswordAction")}</Button>
    </form>
  );
}
type Profile = { username: string; alias: string | null; region_code: string | null; verification_level: string };
export function ProfileForm({ profile }: { profile: Profile }) {
  const t = useTranslations(); const [s, act, pending] = useForm(updateProfile);
  return (
    <form action={act} className="space-y-4">
      <VerificationBadge label={t(`profile.level.${profile.verification_level}`)} />
      <Field label={t("auth.username")} name="username" defaultValue={profile.username} required />
      <Field label={t("profile.alias")} name="alias" defaultValue={profile.alias ?? ""} maxLength={40} />
      <label className="block"><TechLabel>{t("profile.region")}</TechLabel>
        <select name="region" defaultValue={profile.region_code ?? ""} className="mt-1 min-h-11 w-full border border-line bg-graphite px-3 text-sm">
          <option value="">{t("profile.regionNone")}</option>
          {REGIONS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select></label>
      <Msg state={s} okKey="profile.saved" />
      <Button disabled={pending}>{t("profile.save")}</Button>
    </form>
  );
}
export function LogoutButton() {
  const t = useTranslations("auth");
  return <form action={logout}><button className="min-h-11 border border-line px-4 text-sm text-ash">{t("logout")}</button></form>;
}
