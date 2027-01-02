// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MapWorldHud } from "./MapWorldHud";

afterEach(cleanup);

describe("MapWorldHud", () => {
  it("renders compass, formatted sector coordinates, zoom, and radar count", () => {
    render(
      <MapWorldHud
        camera={{ center: [106.8272, -6.1754], zoom: 12.4 }}
        sessionCount={5}
        originActive
      />,
    );

    const hud = screen.getByTestId("map-world-hud");
    expect(hud.textContent).toContain("6.175°S");
    expect(hud.textContent).toContain("106.827°E");
    expect(hud.textContent).toContain("Z12.4");
    expect(hud.textContent).toContain("05 RADAR");
  });

  it("renders standby state when no discovery origin is active", () => {
    render(<MapWorldHud camera={null} sessionCount={null} originActive={false} />);
    const hud = screen.getByTestId("map-world-hud");
    expect(hud.textContent).toContain("STANDBY");
  });
});
