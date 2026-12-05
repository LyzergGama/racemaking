// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("./actions", () => ({
  createVenue: vi.fn(async () => ({})), updateVenue: vi.fn(async () => ({})), setLifecycle: vi.fn(async () => ({})),
  setVerification: vi.fn(async () => ({})), addLink: vi.fn(async () => ({})), removeLink: vi.fn(async () => ({})),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { LifecycleActions, LinksPanel, VerificationPanel } from "./VenueActions";
import { VenueForm } from "./VenueForm";
import { LifecycleBadge, VerificationStatusBadge } from "./badges";
import { LIFECYCLES, TRANSITIONS } from "./model";
import type { VenueDetail } from "./queries";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
afterEach(cleanup);
const venue: VenueDetail = {
  id: "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", slug: "zabaq", name: "Zabaq", alternative_names: ["Zabaq Track"], venue_type: "karting_track", province: "Jawa Barat", city: "Bogor", disciplines: ["karting"],
  lifecycle_status: "draft", verification_status: "unverified", updated_at: "2026-12-06T00:00:00Z", description: "Tes", country: "ID", address: null, reference_lat: null, reference_lng: null, verified_at: null, created_at: "2026-12-06T00:00:00Z", links: [], audit: [],
};
const label = (to: string) => (messages.admin.venues.act.to as Record<string, string>)[to];

describe("badges", () => {
  it("print every status as a word", () => {
    for (const s of LIFECYCLES) { wrap(<LifecycleBadge status={s} />); expect(screen.getByText((messages.admin.venues.lifecycle as Record<string, string>)[s])).toBeTruthy(); cleanup(); }
    wrap(<VerificationStatusBadge status="partially_verified" />);
    expect(screen.getByText("TERVERIFIKASI SEBAGIAN")).toBeTruthy();
  });
});

describe("LifecycleActions", () => {
  it("renders exactly the transitions the state machine allows for each status", () => {
    for (const s of LIFECYCLES) {
      wrap(<LifecycleActions id={venue.id} lifecycle={s} verification="verified" />);
      for (const to of LIFECYCLES) {
        const btn = screen.queryByRole("button", { name: label(to) });
        if (TRANSITIONS[s].includes(to)) expect(btn, `${s} -> ${to}`).toBeTruthy(); else expect(btn, `${s} -> ${to}`).toBeNull();
      }
      cleanup();
    }
  });
  it("disables Approve and explains why until the venue is verified", () => {
    wrap(<LifecycleActions id={venue.id} lifecycle="under_review" verification="partially_verified" />);
    expect((screen.getByRole("button", { name: "Setujui" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/hanya bisa untuk venue berstatus TERVERIFIKASI/)).toBeTruthy();
  });
  it("enables Approve for a verified venue under review", () => {
    wrap(<LifecycleActions id={venue.id} lifecycle="under_review" verification="verified" />);
    expect((screen.getByRole("button", { name: "Setujui" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("an archived venue offers no edit link and no actions", () => {
    wrap(<LifecycleActions id={venue.id} lifecycle="archived" verification="unverified" />);
    expect(screen.queryByRole("link", { name: "Ubah" })).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("VerificationPanel / LinksPanel", () => {
  it("locks verification while approved and hides it when archived", () => {
    wrap(<VerificationPanel id={venue.id} lifecycle="approved" verification="verified" sourceCount={1} />);
    expect((screen.getByRole("button", { name: "Simpan verifikasi" }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    const { container } = wrap(<VerificationPanel id={venue.id} lifecycle="archived" verification="verified" sourceCount={1} />);
    expect(container.querySelector("form")).toBeNull();
  });
  it("tells the admin a source is needed when none exists", () => {
    wrap(<VerificationPanel id={venue.id} lifecycle="draft" verification="unverified" sourceCount={0} />);
    expect(screen.getByText(/Tambahkan sumber verifikasi/)).toBeTruthy();
  });
  it("lists links safely and offers add/remove only while editable", () => {
    const links = [{ id: "l1", kind: "official" as const, url: "https://example.org/a", label: "Situs", note: null, created_at: "x" }];
    wrap(<LinksPanel id={venue.id} lifecycle="draft" links={links} />);
    const a = screen.getByRole("link", { name: "Situs" });
    expect(a.getAttribute("rel")).toContain("noopener"); expect(a.getAttribute("target")).toBe("_blank");
    expect(screen.getByRole("button", { name: "Hapus" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tambah tautan" })).toBeTruthy();
    cleanup();
    wrap(<LinksPanel id={venue.id} lifecycle="archived" links={links} />);
    expect(screen.queryByRole("button", { name: "Hapus" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tambah tautan" })).toBeNull();
  });
});

describe("VenueForm", () => {
  it("create: starts empty, no coordinates guessed, saves as a draft", () => {
    wrap(<VenueForm mode="create" />);
    expect((document.querySelector('input[name="lat"]') as HTMLInputElement).value).toBe("");
    expect((document.querySelector('input[name="lng"]') as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Jangan menebak koordinat/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Buat sebagai draf" })).toBeTruthy();
    expect(document.querySelectorAll('input[name="disciplines"]').length).toBeGreaterThan(5);
    expect(document.querySelector('input[name="status"], select[name="lifecycle_status"], input[name="verification_status"]')).toBeNull(); // status is never a form field
  });
  it("edit: prefilled, carries the id, and marks existing disciplines", () => {
    wrap(<VenueForm mode="edit" venue={venue} />);
    expect((document.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("Zabaq");
    expect((document.querySelector('textarea[name="altNames"]') as HTMLTextAreaElement).value).toBe("Zabaq Track");
    expect(document.querySelector('input[name="id"]')?.getAttribute("value")).toBe(venue.id);
    expect((document.querySelector('input[name="disciplines"][value="karting"]') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Simpan" })).toBeTruthy();
  });
});
