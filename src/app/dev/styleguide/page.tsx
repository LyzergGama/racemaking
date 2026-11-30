import { notFound } from "next/navigation";
import { Button, DataRow, PlaceholderTag, StatusPill, TechLabel, VerificationBadge } from "@/components/ui";
import { Modal, Sheet, Skeleton, TabSet } from "@/components/primitives";
import { PhotoSlot } from "@/components/PhotoSlot";
export default function StyleGuide() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-8">
      <h1 className="font-display text-5xl">Style guide <TechLabel>(dev only, sample content)</TechLabel></h1>
      <div className="flex gap-2">{["obsidian","graphite","line","bone","ash","signal","acid"].map(c => <div key={c} className={`h-12 w-12 border border-line bg-${c}`} title={c} />)}</div>
      <div className="flex flex-wrap items-center gap-2"><Button>Button</Button><PlaceholderTag label="PLACEHOLDER" /><StatusPill>Status</StatusPill><VerificationBadge label="UNVERIFIED" /></div>
      <DataRow k="SAMPLE" v="0.000, 0.000" />
      <PhotoSlot alt="Sample photo slot" className="h-32" />
      <div className="flex gap-2"><Modal title="Sample modal" trigger={<Button>Modal</Button>}><p className="mt-2 text-sm text-ash">Sample content</p></Modal>
        <Sheet title="Sample sheet" trigger={<Button>Sheet</Button>}><p className="mt-2 text-sm text-ash">Sample content</p></Sheet></div>
      <TabSet tabs={[{ id: "a", label: "Sample A", content: "Sample A" }, { id: "b", label: "Sample B", content: "Sample B" }]} />
      <Skeleton className="h-8 w-1/2" />
    </div>
  );
}
