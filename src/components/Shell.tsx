"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Map, Navigation, List, PlusSquare, MessageSquare, User } from "lucide-react";
import { cn } from "@/lib/cn";
const items = [
  { k: "map", href: "/map", Icon: Map },
  { k: "navigate", href: "/navigate", Icon: Navigation },
  { k: "sessions", href: "/sessions", Icon: List },
  { k: "create", href: "/create", Icon: PlusSquare },
  { k: "chats", href: "/chats", Icon: MessageSquare },
  { k: "profile", href: "/profile", Icon: User },
] as const;
export function Shell({ children }: { children: React.ReactNode }) {
  const t = useTranslations(); const path = usePathname();
  const nav = (cls: string, item: string) => items.map(({ k, href, Icon }) => (
    <Link key={k} href={href} aria-current={path.startsWith(href) ? "page" : undefined}
      className={cn(item, path.startsWith(href) ? "text-signal" : "text-ash")}>
      <Icon size={20} aria-hidden /><span className={cn("font-mono text-[10px] tracking-widest", cls)}>{t(`nav.${k}`)}</span>
    </Link>));
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-graphite p-4 md:flex">
        <div className="mb-6"><div className="font-display text-3xl tracking-wide">Race<span className="text-signal">MAKING</span></div>
          <div className="font-mono text-[10px] tracking-widest text-ash">{t("brand.by")}</div></div>
        <nav className="flex flex-col gap-1">{nav("", "flex min-h-11 items-center gap-3 px-2")}</nav>
      </aside>
      <main className="relative min-h-0 flex-1 overflow-y-auto">{children}</main>
      <nav className="flex border-t border-line bg-graphite md:hidden">{nav("text-[9px] tracking-wider", "flex min-h-14 flex-1 flex-col items-center justify-center gap-1")}</nav>
    </div>
  );
}
