 // @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import fragment from "../../../docs/m6c-repair/messages.authorization.id.json";

vi.mock("./authorization-actions", () => ({ createSessionVenue: vi.fn() }));
import { SessionAuthorizationPanel } from "./SessionAuthorizationPanel";
import type { SessionAuthorization } from "./authorization";

const messages = { ...fragment, auth: { generic: "Gagal" }, discovery: { category: { track_session: "Track Session", drag_event: "Drag Event", track_day: "Track Day" } }, admin: { venues: { ...fragment.admin.venues, act: { working: "..." }, err: {} } } };
const wrap = (ui: React.ReactElement) => render(<NextIntlClientProvider locale="id" messages={messages} onError={() => {}}>{ui}</NextIntlClientProvider>);
const V = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const base: SessionAuthorization = { venue_ready: true, boundary_ready: true, tracks: [], authorization: null, eligible_options: [] };
afterEach(cleanup);

describe("SessionAuthorizationPanel", () => {
  it("catalogue not ready: explains the blockers and offers no form", () => {
    wrap(<SessionAuthorizationPanel venueId={V} data={{ ...base, venue_ready: false, boundary_ready: false }} archived={false} />);
    expect(screen.getByText(/Venue katalog harus berstatus/)).toBeTruthy();
    expect(screen.getByText(/Batas venue harus berstatus/)).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
  });
  it("ready and not yet authorized: shows the form with the venue id and only the three competitive categories", () => {
    wrap(<SessionAuthorizationPanel venueId={V} data={base} archived={false} />);
    expect((document.querySelector('input[name="id"]') as HTMLInputElement).value).toBe(V);
    const cats = [...document.querySelectorAll('input[name="categories"]')].map((i) => (i as HTMLInputElement).value);
    expect(cats).toEqual(["track_session", "drag_event", "track_day"]);
    expect((document.querySelector('[name="evidence"]') as HTMLTextAreaElement).required).toBe(true);
    expect((document.querySelector('[name="operator"]') as HTMLInputElement).required).toBe(true);
  });
  it("authorized: lists exactly the options the COMPETE form will offer and no form", () => {
    wrap(<SessionAuthorizationPanel venueId={V} data={{ ...base, authorization: { id: "a", operator_name: "Op", province: "Jawa Barat", permitted_event_types: ["track_session", "track_day"], is_closed_course: true, verification_status: "verified", last_verified_at: null, lat: -6.5, lng: 106.9 },
      eligible_options: [{ category: "track_session", track_id: "t", track_name: "Sentul Kecil Karting" }, { category: "track_day", track_id: "t", track_name: "Sentul Kecil Karting" }] }} archived={false} />);
    expect(screen.getByTestId("authorization-status").textContent).toContain("diotorisasi");
    const items = screen.getByTestId("eligible-options").querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual(["Track Session · Sentul Kecil Karting", "Track Day · Sentul Kecil Karting"]);
    expect(document.querySelector("form")).toBeNull();
  });
  it("authorized but with no eligible option: says so and shows the database's reason per track", () => {
    wrap(<SessionAuthorizationPanel venueId={V} data={{ ...base, tracks: [{ id: "t", name: "Old", discipline: "karting", lifecycle_status: "archived", verification_status: "verified", fits: { track_session: true, drag_event: false, track_day: true }, problems: { track_session: "the track configuration is not approved and verified" } }],
      authorization: { id: "a", operator_name: "Op", province: "P", permitted_event_types: ["track_session"], is_closed_course: true, verification_status: "verified", last_verified_at: null, lat: 0, lng: 0 } }} archived={false} />);
    expect(screen.getByRole("status").textContent).toContain("belum ada pilihan");
    expect(screen.getByText(/not approved and verified/)).toBeTruthy();
  });
  it("archived venue: no form", () => {
    wrap(<SessionAuthorizationPanel venueId={V} data={base} archived />);
    expect(document.querySelector("form")).toBeNull();
  });
});
