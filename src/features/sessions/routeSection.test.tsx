// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";

vi.mock("./routeActions", () => ({ linkRoute: vi.fn(async () => ({})), unlinkRoute: vi.fn(async () => ({})) }));
vi.mock("./actions", () => ({ publishSession: vi.fn(async () => ({})), cancelSession: vi.fn(async () => ({})), deleteDraft: vi.fn(async () => ({})) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { LifecycleActions } from "./LifecycleActions";
import { RouteSection } from "./RouteSection";

const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="id" messages={messages}>{ui}</NextIntlClientProvider>);
const S = "5b1c3c52-0a41-4c3e-9d52-1c1c1c1c1c1c";
const free = [{ id: "r1", title: "Puncak loop" }, { id: "r2", title: "Pantura" }];
afterEach(cleanup);

describe("RouteSection", () => {
  it("convoy without a route: says a route is required and offers only the owner's free routes", () => {
    wrap(<RouteSection sessionId={S} policy="required" canEdit linked={null} available={free} />);
    expect(screen.getByText(/wajib memiliki tepat satu rute/)).toBeTruthy();
    expect(screen.getByRole("option", { name: "Puncak loop" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hubungkan rute" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Buat rute baru" }).getAttribute("href")).toBe("/routes/new");
    expect(document.querySelector('input[name="sessionId"]')?.getAttribute("value")).toBe(S);
  });
  it("community event: the route is described as optional", () => {
    wrap(<RouteSection sessionId={S} policy="optional" canEdit linked={null} available={[]} />);
    expect(screen.getByText(/opsional untuk acara komunitas/)).toBeTruthy();
    expect(screen.getByText(/belum punya rute yang bebas/)).toBeTruthy();
  });
  it("linked route: shows it with view and unlink, and hides the picker", () => {
    wrap(<RouteSection sessionId={S} policy="required" canEdit linked={{ id: "r9", title: "Linked one" }} available={free} />);
    expect(screen.getByText("Linked one")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Lihat rute" }).getAttribute("href")).toBe("/routes/r9");
    expect(screen.getByRole("button", { name: "Lepas rute" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hubungkan rute" })).toBeNull();
  });
  it("read-only status: no link or unlink controls", () => {
    wrap(<RouteSection sessionId={S} policy="optional" canEdit={false} linked={{ id: "r9", title: "Linked one" }} available={free} />);
    expect(screen.queryByRole("button", { name: "Lepas rute" })).toBeNull();
    expect(screen.getByText(/tidak bisa diubah pada status sesi ini/)).toBeTruthy();
  });
  it("never renders coordinates or geometry", () => {
    wrap(<RouteSection sessionId={S} policy="required" canEdit linked={{ id: "r9", title: "Linked one" }} available={[]} />);
    expect(document.body.textContent).not.toMatch(/-?\d+\.\d{3,}/);
  });
});

describe("LifecycleActions publish gate", () => {
  it("a draft convoy without a route has a disabled Publish button", () => {
    wrap(<LifecycleActions id={S} status="draft" routeBlocked />);
    expect((screen.getByRole("button", { name: "Publikasikan" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("an unblocked draft can open the publish confirmation", () => {
    wrap(<LifecycleActions id={S} status="draft" />);
    expect((screen.getByRole("button", { name: "Publikasikan" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
