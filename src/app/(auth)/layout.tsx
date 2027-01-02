export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="rm-grid-bg relative min-h-dvh bg-obsidian">
      <div aria-hidden="true" className="rm-crt-overlay fixed inset-0 z-[60]" />
      <main className="pt-safe pb-safe rm-screen-enter mx-auto grid min-h-dvh max-w-md content-center gap-5 px-5 py-10">
        <div className="space-y-1">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.2em] text-ash">
            <span>RM // OS TERMINAL</span>
            <span className="inline-flex items-center gap-1.5 text-acid">
              <span className="rm-status-pulse h-1.5 w-1.5 bg-acid" aria-hidden />
              ACCESS
            </span>
          </div>
          <div className="font-display text-5xl leading-none tracking-[0.06em]">
            Race<span className="text-signal">MAKING</span>
          </div>
          <div className="stripe mt-2" aria-hidden />
        </div>
        <div className="rm-hud-panel rm-hud-brackets space-y-5 p-6">{children}</div>
      </main>
    </div>
  );
}
