import { notFound } from "next/navigation";
import { isAdmin } from "@/features/venues/queries";
/** Admin area. A non-administrator gets the same 404 as a page that does not exist; the database enforces the real boundary. */
export const dynamic = "force-dynamic";
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  if (!(await isAdmin())) notFound();
  return children;
}
