// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import messages from "../../messages/id.json";
import type { SheetSnap } from "./AppShellState";
import {
  applyRubberBand,
  BottomSheet,
  cycleSnap,
  resolveNextSnap,
  SNAP_HEIGHT_PCT,
  stepSnap,
} from "./BottomSheet";

afterEach(cleanup);

function Harness({ initial = "peek" }: { initial?: SheetSnap }) {
  const [snap, setSnap] = useState<SheetSnap>(initial);
  return (
    <NextIntlClientProvider locale="id" messages={messages}>
      <div style={{ height: 800, position: "relative" }}>
        <BottomSheet
          ariaLabel="Sesi terdekat"
          snap={snap}
          onSnapChange={setSnap}
          header={<h2>Sesi terdekat</h2>}
        >
          <p>Konten panel</p>
        </BottomSheet>
      </div>
    </NextIntlClientProvider>
  );
}

describe("BottomSheet physics helpers", () => {
  it("applies damped rubber-band resistance outside min/max detents", () => {
    expect(applyRubberBand(50)).toBe(50);
    const below = applyRubberBand(10);
    expect(below).toBeGreaterThan(10);
    expect(below).toBeLessThan(SNAP_HEIGHT_PCT.peek);
    const above = applyRubberBand(110);
    expect(above).toBeGreaterThan(SNAP_HEIGHT_PCT.full);
    expect(above).toBeLessThan(110);
  });

  it("snaps by velocity on fast flicks and by nearest detent on slow release", () => {
    expect(resolveNextSnap(36, -0.5, "peek")).toBe("half");
    expect(resolveNextSnap(36, -1.1, "peek")).toBe("full");
    expect(resolveNextSnap(75, 0.5, "full")).toBe("half");
    expect(resolveNextSnap(75, 1.1, "full")).toBe("peek");
    expect(resolveNextSnap(52, 0, "peek")).toBe("half");
    expect(resolveNextSnap(80, 0, "half")).toBe("full");
    expect(resolveNextSnap(32, 0, "half")).toBe("peek");
  });

  it("cycles and steps snap detents cleanly", () => {
    expect(cycleSnap("peek")).toBe("half");
    expect(cycleSnap("half")).toBe("full");
    expect(cycleSnap("full")).toBe("peek");
    expect(stepSnap("peek", 1)).toBe("half");
    expect(stepSnap("peek", -1)).toBe("peek");
    expect(stepSnap("full", 1)).toBe("full");
    expect(stepSnap("full", -1)).toBe("half");
  });
});

describe("BottomSheet component", () => {
  it("cycles detents when tapping the drag handle and supports keyboard controls", async () => {
    const user = userEvent.setup();
    render(<Harness initial="peek" />);

    const section = screen.getByRole("region", { name: "Sesi terdekat" });
    expect(section.getAttribute("data-sheet-snap")).toBe("peek");

    const handle = screen.getByRole("button", { name: /Perluas panel/i });
    await user.click(handle);
    expect(section.getAttribute("data-sheet-snap")).toBe("half");

    await user.click(screen.getByRole("button", { name: /Perkecil panel/i }));
    expect(section.getAttribute("data-sheet-snap")).toBe("full");

    await user.keyboard("{Escape}");
    expect(section.getAttribute("data-sheet-snap")).toBe("peek");

    handle.focus();
    await user.keyboard("{ArrowUp}");
    expect(section.getAttribute("data-sheet-snap")).toBe("half");

    await user.keyboard("{ArrowDown}");
    expect(section.getAttribute("data-sheet-snap")).toBe("peek");
  });

  it("updates detent after pointer drag gesture", () => {
    render(<Harness initial="peek" />);
    const section = screen.getByRole("region", { name: "Sesi terdekat" });
    const handle = screen.getByRole("button", { name: /Perluas panel/i });
    const dragZone = handle.parentElement!.parentElement!;

    fireEvent.pointerDown(dragZone, { pointerId: 1, button: 0, clientY: 600, pointerType: "touch" });
    fireEvent.pointerMove(dragZone, { pointerId: 1, clientY: 360, pointerType: "touch" });
    fireEvent.pointerUp(dragZone, { pointerId: 1, clientY: 360, pointerType: "touch" });

    expect(["half", "full"]).toContain(section.getAttribute("data-sheet-snap"));
  });
});
