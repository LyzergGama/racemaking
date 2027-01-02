// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("./actions", () => ({
  createSession: vi.fn(async () => ({})),
  createSessionDraft: vi.fn(async () => ({})), updateSession: vi.fn(async () => ({})),
  publishSession: vi.fn(async () => ({})), completeSession: vi.fn(async () => ({})),
  cancelSession: vi.fn(async () => ({})), deleteDraft: vi.fn(async () => ({})),
}));
vi.mock("./MeetingPointPicker", () => ({ MeetingPointPicker: ({ label }: { label: string }) => <div data-testid="map-picker" aria-label={label} /> }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { LifecycleActions } from "./LifecycleActions";
import { SessionForm } from "./SessionForm";
import type { OwnerSession, TrackOption } from "./queries";
import type { SessionStatus } from "./lifecycle";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const opt = (category: TrackOption["category"], venue: string, province: string, track: string, n: number): TrackOption => ({
  category, approved_venue_id: `0000000${n}-0000-4000-8000-000000000000`, venue_name: venue, province, track_id: `1000000${n}-0000-4000-8000-000000000000`, track_name: track,
  discipline: "road_racing", layout_kind: "closed_circuit", direction: "clockwise", length_m: 2500,
});
const trackOptions: TrackOption[] = [
  opt("track_session", "Sirkuit A", "Jawa Barat", "Full", 1),
  opt("drag_event", "Sirkuit A", "Jawa Barat", "Strip", 2),
  opt("track_day", "Sirkuit B", "Jawa Timur", "Short", 3),
];
const session = (status: SessionStatus, over: Partial<OwnerSession> = {}): OwnerSession => ({
  id: "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", title: "Sunday ride", category: "meet_up", status, starts_at: "2026-12-12T01:00:00.000Z", ends_at: "2026-12-12T04:00:00.000Z", capacity: 20,
  area_label: "Bandung", venue: null, description: "Santai", requirements: "Helm", vehicle_kind: null, destination_label: null, residential_confirmed: true,
  created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z", venue_id: null, meeting_point: { lat: -6.9, lng: 107.6 }, ...over,
});
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(cleanup);

describe("create form", () => {
  it("starts as RIDE with Publish-by-Default primary CTA and explicit Save Draft alternative", () => {
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    expect(screen.getByTestId("map-picker")).toBeTruthy();
    expect(document.querySelector('input[name="lat"]')).toBeTruthy();
    expect(document.querySelector('input[name="lng"]')).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /bukan lokasi tempat tinggal/ })).toBeTruthy();
    expect(screen.getByText(/Privasi lokasi/)).toBeTruthy();
    expect(screen.queryByLabelText(/Venue terverifikasi/)).toBeNull();
    // Phase 9: Publish is default primary action; Save Draft remains explicit alternative
    expect(screen.getByRole("button", { name: "Publikasikan sesi" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Simpan sebagai draf" })).toBeTruthy();
  });
  it("RIDE: venue is optional; choosing one hides the private pin and residential claim, and COMPETE tracks never appear", async () => {
    const u = userEvent.setup();
    const rideVenues = [{ id: "00000001-0000-4000-8000-000000000000", name: "Sirkuit A", province: "Jawa Barat" }];
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} rideVenues={rideVenues} venuesFailed={false} />);
    const sel = screen.getByLabelText(/Venue \(opsional\)/) as HTMLSelectElement;
    expect(sel.value).toBe(""); expect(sel.required).toBe(false);
    expect(screen.getByTestId("map-picker")).toBeTruthy();
    expect(within(sel).getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual(["", rideVenues[0].id]);
    await u.selectOptions(sel, rideVenues[0].id);
    expect(screen.queryByTestId("map-picker")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /bukan lokasi tempat tinggal/ })).toBeNull();
    expect(document.querySelector('input[name="lat"]')).toBeNull();
    expect(screen.queryByLabelText(/Venue dan konfigurasi trek/)).toBeNull();
    await u.selectOptions(sel, "");
    expect(screen.getByTestId("map-picker")).toBeTruthy();
  });
  it("RIDE without any listed venue shows no venue select (pin only, as before)", () => {
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} rideVenues={[]} venuesFailed={false} />);
    expect(screen.queryByLabelText(/Venue \(opsional\)/)).toBeNull();
    expect(screen.getByTestId("map-picker")).toBeTruthy();
  });
  it("RIDE offers all five revamped RIDE kinds", () => {
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    const opts = within(screen.getByLabelText("Kategori")).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect(opts).toEqual(["", "meet_up", "group_ride", "community_event", "touring", "premium_event"]);
  });
  it("Touring shows multi-stop checkpoint controls and Premium Event shows payment coming-soon notice", async () => {
    const u = userEvent.setup();
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    await u.selectOptions(screen.getByLabelText("Kategori"), "touring");
    expect(screen.getByText(/Titik singgah Touring/i)).toBeTruthy();
    await u.selectOptions(screen.getByLabelText("Kategori"), "premium_event");
    expect(screen.getByText(/Pembayaran segera hadir/i)).toBeTruthy();
  });
  it("COMPETE removes the map and coordinates, lists all four RACE kinds, and filters approved venues/tracks", async () => {
    const u = userEvent.setup();
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    await u.click(screen.getByRole("radio", { name: /COMPETE/ }));
    expect(screen.queryByTestId("map-picker")).toBeNull();
    expect(screen.queryByLabelText(/Lintang/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const cats = within(screen.getByLabelText("Kategori")).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect(cats).toEqual(["", "track_day_solo", "track_day_multiplayer", "drag_race_solo", "drag_race_multiplayer"]);
    const venueNames = () => within(screen.getByLabelText(/Venue dan konfigurasi trek/)).getAllByRole("option").slice(1).map((o) => o.textContent);
    expect((screen.getByLabelText(/Venue dan konfigurasi trek/) as HTMLSelectElement).disabled).toBe(true); // no category yet
    await u.selectOptions(screen.getByLabelText("Kategori"), "track_day_solo");
    expect(venueNames()).toEqual(["Sirkuit B · Jawa Timur · Short (2.50 km)"]);
    expect((screen.getByLabelText("Kapasitas peserta") as HTMLInputElement).value).toBe("1");
    await u.selectOptions(screen.getByLabelText("Kategori"), "drag_race_multiplayer");
    expect(venueNames()).toEqual(["Sirkuit A · Jawa Barat · Strip (2.50 km)"]);
    expect(screen.getByLabelText(/Jarak lintasan/i)).toBeTruthy();
  });
  it("COMPETE says so when no venue permits the category", async () => {
    const u = userEvent.setup();
    wrap(<SessionForm mode="create" provider={null} trackOptions={[]} venuesFailed={false} />);
    await u.click(screen.getByRole("radio", { name: /COMPETE/ }));
    await u.selectOptions(screen.getByLabelText("Kategori"), "drag_race_solo");
    expect(screen.getByText(/Belum ada venue dan konfigurasi trek yang disetujui/)).toBeTruthy();
  });
  it("previews the instant in all three zones and reads input in the chosen zone", async () => {
    const u = userEvent.setup();
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    await u.type(screen.getByLabelText("Tanggal mulai"), "2026-12-12");
    await u.type(screen.getByLabelText("Jam mulai"), "08:00");
    await u.selectOptions(screen.getByLabelText("Zona waktu"), "WIT");
    const out = screen.getByText(/Waktu sebenarnya/).closest("output")!;
    expect(out.textContent).toContain("2026-12-11T23:00:00.000Z"); // 08:00 WIT is 23:00Z the day before, not 08:00Z
  });
  it("blocks submit on the client and focuses the first bad field", async () => {
    const u = userEvent.setup();
    wrap(<SessionForm mode="create" provider={null} trackOptions={trackOptions} venuesFailed={false} />);
    await u.selectOptions(screen.getByLabelText("Kategori"), "meet_up");
    await u.click(screen.getByRole("button", { name: "Simpan sebagai draf" }));
    const alert = screen.getAllByRole("alert")[0];
    expect(alert.textContent).toMatch(/Judul wajib diisi/);
    expect(document.activeElement?.id).toBe("title");
    expect(screen.getByLabelText(/Judul/).getAttribute("aria-invalid")).toBe("true");
  });
});

describe("edit form follows lifecycle scope", () => {
  it("draft (full): schedule and capacity editable, category/location locked and explained", () => {
    wrap(<SessionForm mode="edit" provider={null} session={session("draft")} scope="full" />);
    expect(screen.getByLabelText("Kapasitas peserta")).toBeTruthy();
    expect(screen.getByLabelText("Zona waktu")).toBeTruthy();
    expect(screen.queryByLabelText("Kategori")).toBeNull();
    expect(screen.queryByTestId("map-picker")).toBeNull();
    expect(screen.getByText(/Kategori dan lokasi tidak bisa diubah/)).toBeTruthy();
    expect((screen.getByLabelText(/Judul/) as HTMLInputElement).value).toBe("Sunday ride");
    expect((screen.getByLabelText("Jam mulai") as HTMLInputElement).value).toBe("08:00"); // 01:00Z shown as WIB
  });
  it("published (wording): only title, description and requirements", () => {
    wrap(<SessionForm mode="edit" provider={null} session={session("published")} scope="wording" />);
    expect(screen.getByLabelText(/Judul/)).toBeTruthy();
    expect(screen.getByLabelText("Deskripsi")).toBeTruthy();
    expect(screen.getByLabelText("Persyaratan")).toBeTruthy();
    for (const l of ["Kapasitas peserta", "Zona waktu", "Tanggal mulai", "Kendaraan"]) expect(screen.queryByLabelText(l)).toBeNull();
    expect(screen.getByText(/Hanya kata-kata/)).toBeTruthy();
  });
});

describe("lifecycle actions", () => {
  const labels = () => ["Publikasikan", "Selesaikan sesi", "Ubah", "Batalkan sesi", "Hapus draf"].filter((l) => screen.queryByRole(l === "Ubah" ? "link" : "button", { name: l }));
  it.each<[SessionStatus, string[]]>([
    ["draft", ["Publikasikan", "Ubah", "Batalkan sesi", "Hapus draf"]],
    ["published", ["Ubah", "Batalkan sesi"]],
    ["open", ["Ubah", "Batalkan sesi"]],
    ["full", ["Ubah", "Batalkan sesi"]],
    ["in_progress", ["Selesaikan sesi", "Ubah", "Batalkan sesi"]],
    ["completed", []], ["cancelled", []], ["expired", []],
  ])("%s shows exactly %j", (status, expected) => {
    wrap(<LifecycleActions id="5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c" status={status} />);
    expect(labels()).toEqual(expected);
  });
  it("destructive actions open a confirmation dialog first, and can be dismissed", async () => {
    const u = userEvent.setup();
    wrap(<LifecycleActions id="5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c" status="draft" />);
    await u.click(screen.getByRole("button", { name: "Hapus draf" }));
    const dlg = screen.getByRole("dialog");
    expect(within(dlg).getByText("Hapus draf ini?")).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Ya, hapus draf" })).toBeTruthy();
    await u.click(within(dlg).getByRole("button", { name: "Kembali" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await u.click(screen.getByRole("button", { name: "Batalkan sesi" }));
    expect(within(screen.getByRole("dialog")).getByText("Batalkan sesi ini?")).toBeTruthy();
  });
  it("complete action opens a confirmation dialog when in_progress", async () => {
    const u = userEvent.setup();
    wrap(<LifecycleActions id="5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c" status="in_progress" />);
    await u.click(screen.getByRole("button", { name: "Selesaikan sesi" }));
    const dlg = screen.getByRole("dialog");
    expect(within(dlg).getByText("Selesaikan sesi ini?")).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Ya, selesaikan sesi" })).toBeTruthy();
  });
});
