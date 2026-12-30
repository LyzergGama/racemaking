import { Skeleton } from "@/components/primitives";

export default function Loading() {
  return (
    <div role="status" aria-busy className="mx-auto max-w-3xl space-y-4 p-4 md:p-8">
      <Skeleton className="h-9 w-44" />
      <div className="stripe opacity-40" aria-hidden />
      <Skeleton className="h-32 w-full border border-line" />
      <Skeleton className="h-32 w-full border border-line" />
    </div>
  );
}
