import { Skeleton } from "@/components/primitives";
export default function Loading() {
  return <div role="status" aria-busy className="mx-auto max-w-4xl space-y-3 p-4 md:p-8"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-11 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>;
}
