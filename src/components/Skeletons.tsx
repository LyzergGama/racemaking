import { Skeleton } from "./primitives";

/** Industrial motorsport loading skeletons matched to actual screen geometry. */

export function SessionsListSkeleton() {
  return (
    <div role="status" aria-busy className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-11 w-28" />
      </div>
      <div className="flex gap-4">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-6 w-24" />
      </div>
      <div className="stripe opacity-40" aria-hidden />
      <div className="flex gap-2 border-b border-line pb-2">
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-9 w-24" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
        <Skeleton className="h-11 w-24" />
      </div>
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3 border border-line border-l-4 border-l-line bg-graphite p-4">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-5 w-28" />
              <Skeleton className="h-5 w-20" />
            </div>
            <Skeleton className="h-8 w-3/4" />
            <div className="grid gap-2 sm:grid-cols-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-36" />
            </div>
            <div className="flex gap-2 pt-1">
              <Skeleton className="h-11 w-24" />
              <Skeleton className="h-11 w-20" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SessionDetailSkeleton() {
  return (
    <div role="status" aria-busy className="mx-auto max-w-3xl space-y-5 p-4 md:p-8">
      <Skeleton className="h-6 w-32" />
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-20" />
        </div>
        <Skeleton className="h-11 w-4/5" />
        <div className="stripe opacity-40" aria-hidden />
      </div>
      <div className="space-y-3 border border-line bg-graphite p-4">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-10 w-48" />
        <div className="flex flex-col gap-2 sm:flex-row">
          <Skeleton className="h-11 w-full sm:w-56" />
          <Skeleton className="h-11 w-full sm:w-44" />
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton className="h-7 w-32" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between border-b border-line py-2.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-36" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProfileSkeleton() {
  return (
    <div role="status" aria-busy className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <Skeleton className="h-9 w-36" />
      <Skeleton className="h-40 w-full border border-line" />
      <div className="flex gap-3">
        <Skeleton className="h-11 w-28" />
        <Skeleton className="h-11 w-28" />
      </div>
      <div className="space-y-3 pt-2">
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-36" />
      </div>
    </div>
  );
}

export function FormScreenSkeleton() {
  return (
    <div role="status" aria-busy className="mx-auto max-w-2xl space-y-4 p-4 md:p-8">
      <Skeleton className="h-9 w-44" />
      <div className="stripe opacity-40" aria-hidden />
      <Skeleton className="h-4 w-3/4" />
      <div className="space-y-4 pt-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-11 w-full" />
          </div>
        ))}
        <Skeleton className="h-11 w-40" />
      </div>
    </div>
  );
}

export function SimpleListSkeleton({ maxW = "max-w-3xl" }: { maxW?: string }) {
  return (
    <div role="status" aria-busy className={`mx-auto ${maxW} space-y-4 p-4 md:p-8`}>
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-9 w-48" />
      <div className="stripe opacity-40" aria-hidden />
      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-2 border border-line bg-graphite p-4">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function MapViewportSkeleton() {
  return (
    <div
      role="status"
      aria-busy
      className="relative h-full min-h-[480px] overflow-hidden bg-obsidian"
      style={{
        backgroundImage:
          "linear-gradient(var(--color-line) 1px,transparent 1px),linear-gradient(90deg,var(--color-line) 1px,transparent 1px)",
        backgroundSize: "48px 48px",
      }}
    >
      <div className="pt-safe absolute left-3 right-3 top-3 flex gap-2">
        <Skeleton className="h-11 w-32 border border-line" />
        <Skeleton className="h-11 w-24 border border-line" />
      </div>
      <div className="absolute inset-x-0 bottom-0 h-44 border-t border-line bg-graphite/95 p-4 md:inset-y-0 md:left-auto md:h-auto md:w-80 md:border-l md:border-t-0">
        <div className="mx-auto mb-3 h-1 w-10 bg-line md:hidden" aria-hidden />
        <Skeleton className="h-7 w-36" />
        <div className="mt-4 space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    </div>
  );
}
