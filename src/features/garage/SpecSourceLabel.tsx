import { useTranslations } from "next-intl";
import { StatusPill, VerificationBadge } from "@/components/ui";
import { specSourceKey } from "./spec-source";
export function SpecSourceLabel({ source }: { source: string }) {
  const t = useTranslations();
  const label = t(specSourceKey(source));
  return source === "independently_verified" ? <StatusPill>{label}</StatusPill> : <VerificationBadge label={label} />;
}
