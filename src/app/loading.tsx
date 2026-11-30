import { Skeleton } from "@/components/primitives";
export default function Loading() {
  return <div role="status" aria-busy className="h-dvh space-y-3 p-6"><Skeleton className="h-10 w-1/3" /><Skeleton className="h-40 w-full" /></div>;
}
