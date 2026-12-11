// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it } from "vitest";
import messages from "../../../messages/id.json";
import { parseSessionGeometry } from "./geometry";
import { VenueGeometry } from "./VenueGeometry";

afterEach(cleanup);
const poly = { type: "Polygon", coordinates: [[[106.0, -6.0], [106.1, -6.0], [106.1, -5.9], [106.0, -5.9], [106.0, -6.0]]] };
const track = { name: "Full", discipline: "road_racing", layout_kind: "closed_circuit", direction: "clockwise", length_m: 2500,
  layout: { type: "LineString", coordinates: [[106.01, -5.99], [106.05, -5.99], [106.05, -5.95], [106.01, -5.95], [106.01, -5.99]] },
  start_finish_line: { type: "LineString", coordinates: [[106.03, -5.9905], [106.03, -5.9895]] }, finish_line: null };
const show = (raw: unknown) => render(<NextIntlClientProvider locale="id" messages={messages}><VenueGeometry geometry={parseSessionGeometry(raw)!} provider={null} /></NextIntlClientProvider>);

describe("VenueGeometry", () => {
  it("COMPETE: names the configuration, direction and length, and draws boundary, layout and gate from the stored data", () => {
    const { container } = show({ venue: { name: "Sirkuit A", province: "JB" }, boundary: poly, track });
    expect(screen.getByText("Full")).toBeTruthy();
    expect(screen.getByText("Searah jarum jam")).toBeTruthy();
    expect(screen.getByText("2.50 km")).toBeTruthy();
    expect(container.querySelectorAll("polygon").length).toBe(1);
    expect(container.querySelectorAll("polyline").length).toBe(2); // layout + one gate
    expect(screen.getByText(/bukan izin balap di jalan umum/)).toBeTruthy();
  });
  it("RIDE venue: boundary only, no track row and no layout", () => {
    const { container } = show({ venue: { name: "Sirkuit A", province: "JB" }, boundary: poly, track: null });
    expect(screen.queryByText("Konfigurasi lintasan")).toBeNull();
    expect(container.querySelectorAll("polyline").length).toBe(0);
    expect(container.querySelectorAll("polygon").length).toBe(1);
    expect(screen.getByText(/tidak membutuhkan konfigurasi lintasan/)).toBeTruthy();
  });
  it("without a map provider it falls back to the schematic of exactly the stored geometry (no basemap, no guess)", () => {
    show({ venue: { name: "Sirkuit A", province: "JB" }, boundary: poly, track });
    expect(screen.getByRole("img", { name: /Sketsa skematis/ })).toBeTruthy();
  });
});
