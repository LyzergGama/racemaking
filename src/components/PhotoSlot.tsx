import { useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { TechLabel } from "@/components/ui";
/** Placeholder for owner-supplied automotive photography. Pass `src` once a photo exists; `alt` is always required. */
export function PhotoSlot({ alt, src, className }: { alt: string; src?: string; className?: string }) {
  const t = useTranslations("placeholder");
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} className={cn("h-full w-full border border-line object-cover", className)} />;
  }
  return (
    <div
      role="img"
      aria-label={alt}
      className={cn(
        "rm-hud-brackets rm-grid-bg grid place-items-center border border-dashed border-line bg-graphite/70",
        className,
      )}
    >
      <TechLabel>{t("photo")}</TechLabel>
    </div>
  );
}
