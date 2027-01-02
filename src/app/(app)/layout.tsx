import { Suspense } from "react";
import { AppShellProvider } from "@/components/AppShellState";
import { Shell } from "@/components/Shell";
import { SessionUxOverlay } from "@/features/session-ux/SessionUxOverlay";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShellProvider>
      <Shell>{children}</Shell>
      <Suspense fallback={null}>
        <SessionUxOverlay />
      </Suspense>
    </AppShellProvider>
  );
}
