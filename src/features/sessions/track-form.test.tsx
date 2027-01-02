 // @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";

vi.mock("./actions", () => ({ createSession: vi.fn(), createSessionDraft: vi.fn(), updateSession: vi.fn() }));
vi.mock("./MeetingPointPicker", () => ({ MeetingPointPicker: () => <div /> }));
import { SessionForm } from "./SessionForm";
import type { TrackOption } from "./queries";

const AV = "4a803aee-833f-46e6-9b49-c0406d167d0a", TR = "57b6fe4e-69ea-4dd5-9375-1cf28dccd41d", AV2 = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c", TR2 = "6c2d4d63-1b52-4d4f-8e63-2d2d2d2d2d2d";
const opt = (category: TrackOption["category"], av: string, venue: string, tr: string, track: string): TrackOption => ({ category, approved_venue_id: av, venue_name: venue, province: "Jawa Barat", track_id: tr, track_name: track, discipline: "karting", layout_kind: "closed_circuit", direction: "counterclockwise", length_m: 1234 });
const options = [opt("track_session", AV, "Sentul Kecil", TR, "Karting"), opt("track_day", AV, "Sentul Kecil", TR, "Karting"), opt("drag_event", AV2, "Strip", TR2, "Quarter mile")];
afterEach(cleanup);
const wrap = (o: TrackOption[]) => render(<NextIntlClientProvider locale="id" messages={{}} onError={() => {}} getMessageFallback={({ namespace, key }) => `${namespace}.${key}`}><SessionForm mode="create" provider={null} trackOptions={o} venuesFailed={false} /></NextIntlClientProvider>);
const sel = (n: string) => document.querySelector(`select[name="${n}"]`) as HTMLSelectElement;
const hidden = () => document.querySelector('input[type="hidden"][name="venueId"]') as HTMLInputElement;

describe("COMPETE form shows and submits the Sentul Kecil ids", () => {
  it("lists the venue/track for its categories and posts the venue id and track id of the chosen option", async () => {
    const u = userEvent.setup(); wrap(options);
    await u.click(document.querySelector('input[type="radio"][value="compete"]') as HTMLInputElement);
    await u.selectOptions(sel("sessionKind"), "track_day_multiplayer");
    const labels = [...sel("trackId").options].map((o) => o.textContent);
    expect(labels).toContain("Sentul Kecil · Jawa Barat · Karting (1.23 km)");
    expect([...sel("trackId").options].map((o) => o.value)).toEqual(["", TR]);
    await u.selectOptions(sel("trackId"), TR);
    expect(sel("trackId").value).toBe(TR);
    expect(hidden().value).toBe(AV);
  });
  it("switching category clears the selection, and another category offers only its own pairs", async () => {
    const u = userEvent.setup(); wrap(options);
    await u.click(document.querySelector('input[type="radio"][value="compete"]') as HTMLInputElement);
    await u.selectOptions(sel("sessionKind"), "track_day_multiplayer"); await u.selectOptions(sel("trackId"), TR);
    await u.selectOptions(sel("sessionKind"), "drag_race_multiplayer");
    expect(sel("trackId").value).toBe(""); expect(hidden().value).toBe("");
    expect([...sel("trackId").options].map((o) => o.value)).toEqual(["", TR2]);
  });
  it("with no eligible option the select has nothing to pick (the symptom of the reported defect)", async () => {
    const u = userEvent.setup(); wrap([]);
    await u.click(document.querySelector('input[type="radio"][value="compete"]') as HTMLInputElement);
    await u.selectOptions(sel("sessionKind"), "track_day_solo");
    expect([...sel("trackId").options].map((o) => o.value)).toEqual([""]);
  });
});
