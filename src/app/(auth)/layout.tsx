export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="pt-safe pb-safe rm-screen-enter mx-auto grid min-h-dvh max-w-sm content-center gap-6 px-6 py-8">
      <div className="font-display text-4xl tracking-wide">Race<span className="text-signal">MAKING</span></div>
      {children}
    </main>
  );
}
