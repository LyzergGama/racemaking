// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
vi.mock("./geometry-actions", () => {
  const a = vi.fn(async () => ({}));
  return { saveBoundary: a, saveTrack: a, setGeoLifecycle: a, setGeoVerification: a, addGeoLink: a, removeGeoLink: a };
});
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
import { BoundaryForm, TrackForm } from "./GeoForms";
import { GeoSchematic } from "./GeoPreview";
import { Blockers, GeoAuditList, GeoLifecycleActions, GeoLinksPanel, geometryEditable } from "./GeoPanels";
import { LIFECYCLES, TRANSITIONS } from "./model";
const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
afterEach(cleanup);
const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const label = (to: string) => (messages.admin.venues.act.to as Record<string, string>)[to];

describe("GeoLifecycleActions", () => {
  it("shows exactly the transitions the shared state machine allows", () => {
    for (const s of LIFECYCLES) {
      wrap(<GeoLifecycleActions subject="track" id={V} venueId={V} lifecycle={s} approvalBlockers={[]} />);
      for (const to of LIFECYCLES) {
        const b = screen.queryByRole("button", { name: label(to) });
        if (TRANSITIONS[s].includes(to)) expect(b, `${s}->${to}`).toBeTruthy(); else expect(b, `${s}->${to}`).toBeNull();
      }
      cleanup();
    }
  });
  it("disables Approve while the database lists blockers, and explains", () => {
    wrap(<GeoLifecycleActions subject="boundary" id={V} venueId={V} lifecycle="under_review" approvalBlockers={["the venue must be approved first"]} />);
    expect((screen.getByRole("button", { name: "Setujui" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/lihat daftar syarat/)).toBeTruthy();
  });
  it("enables Approve when nothing blocks it", () => {
    wrap(<GeoLifecycleActions subject="track" id={V} venueId={V} lifecycle="under_review" approvalBlockers={[]} />);
    expect((screen.getByRole("button", { name: "Setujui" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Blockers / editing rules", () => {
  it("lists review and approval blockers, or confirms none", () => {
    wrap(<Blockers review={["a verification source link is required"]} approval={["the track configuration must be verified"]} lifecycle="draft" />);
    expect(screen.getByText("a verification source link is required")).toBeTruthy();
    expect(screen.getByText("the track configuration must be verified")).toBeTruthy();
    cleanup();
    wrap(<Blockers review={[]} approval={[]} lifecycle="under_review" />);
    expect(screen.getAllByText("Semua syarat terpenuhi.")).toHaveLength(2);
  });
  it("hides blockers for archived items; geometry is editable only in draft/rejected", () => {
    const { container } = wrap(<Blockers review={["x"]} approval={["y"]} lifecycle="archived" />);
    expect(container.textContent).toBe("");
    expect(LIFECYCLES.filter(geometryEditable)).toEqual(["draft", "rejected"]);
  });
});

describe("forms", () => {
  it("boundary form starts empty (nothing prefilled) and states that a boundary is not a layout", () => {
    wrap(<BoundaryForm venueId={V} provider={null} />);
    expect((screen.getByLabelText(/GeoJSON/i) as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByText(/bukan layout lintasan/)).toBeTruthy();
  });
  it("track form restricts directions to the layout kind and starts empty", () => {
    wrap(<TrackForm venueId={V} provider={null} />);
    const dir = screen.getByLabelText(/arah putaran/i) as HTMLSelectElement;
    expect([...dir.options].map((o) => o.value)).toEqual(["clockwise", "counterclockwise"]);
    expect((screen.getByLabelText(/Layout lintasan/i) as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByLabelText(/Garis finis terpisah/i)).toBeNull();
  });
});

describe("preview, evidence and audit", () => {
  it("renders a schematic of stored geometry, or an empty note", () => {
    const { container } = wrap(<GeoSchematic data={{ boundary: { type: "Polygon", coordinates: [[[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01], [0, 0]]] }, tracks: [{ id: "t", name: "T", layout: { type: "LineString", coordinates: [[0, 0], [0.005, 0], [0.005, 0.003], [0, 0.003], [0, 0]] }, gates: [{ type: "LineString", coordinates: [[0.0025, -0.0002], [0.0025, 0.0002]] }] }] }} />);
    expect(container.querySelectorAll("polygon")).toHaveLength(1); expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(screen.getByRole("img")).toBeTruthy();
    cleanup();
    wrap(<GeoSchematic data={{}} />);
    expect(screen.getByText(messages.admin.venues.geo.map.empty)).toBeTruthy();
  });
  it("evidence panel lists links and hides add/remove for archived subjects", () => {
    const links = [{ id: "l", kind: "verification_source" as const, url: "https://example.org/x", label: "Survey", note: null, created_at: "t" }];
    wrap(<GeoLinksPanel subject="boundary" id={V} venueId={V} lifecycle="draft" links={links} />);
    expect(screen.getByText("Survey")).toBeTruthy(); expect(screen.getByRole("button", { name: "Tambah tautan" })).toBeTruthy();
    cleanup();
    wrap(<GeoLinksPanel subject="boundary" id={V} venueId={V} lifecycle="archived" links={links} />);
    expect(screen.queryByRole("button", { name: "Tambah tautan" })).toBeNull(); expect(screen.queryByRole("button", { name: "Hapus" })).toBeNull();
  });
  it("audit history shows subject, actor, transition and reason", () => {
    wrap(<GeoAuditList trackNames={{ t1: "Full" }} entries={[{ id: 1, subject: "track_configuration", track_configuration_id: "t1", action: "lifecycle_changed", actor: "admin1", from_lifecycle: "under_review", to_lifecycle: "approved", from_verification: "verified", to_verification: "verified", note: "inside boundary", changes: { lifecycle_status: { from: "a", to: "b" } }, created_at: "2026-12-07T00:00:00Z" }]} />);
    expect(screen.getByText(/Full/)).toBeTruthy(); expect(screen.getByText("inside boundary")).toBeTruthy(); expect(screen.getByText(/admin1/)).toBeTruthy();
    cleanup();
    wrap(<GeoAuditList entries={[]} trackNames={{}} />);
    expect(screen.getByText(messages.admin.venues.geo.audit.none)).toBeTruthy();
  });
});
