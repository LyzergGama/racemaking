// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import { AcceptedModal } from "./AcceptedModal";

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

describe("AcceptedModal", () => {
  const basePayload = {
    notificationId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    title: "Sentul Track Day Morning",
    sessionKind: "track_day_multiplayer" as const,
    category: "track_day" as const,
    startsAt: "2027-01-10T01:00:00.000Z",
    endsAt: "2027-01-10T06:00:00.000Z",
    googleMapsUrl: "https://www.google.com/maps/dir/?api=1&destination=-6.535,106.858&travelmode=driving",
    venueName: "Sirkuit Sentul",
  };

  it("renders YOU'RE ACCEPTED! with RaceMAKING Navigation, Google Maps, and Later actions", async () => {
    const u = userEvent.setup();
    const onNavigate = vi.fn();
    const onGoogleMaps = vi.fn();
    const onLater = vi.fn();

    wrap(
      <AcceptedModal
        payload={basePayload}
        onNavigate={onNavigate}
        onGoogleMaps={onGoogleMaps}
        onLater={onLater}
      />,
    );

    expect(screen.getByRole("heading", { name: "YOU'RE ACCEPTED!" })).toBeTruthy();
    expect(screen.getByText("Sentul Track Day Morning")).toBeTruthy();
    expect(screen.getByText(/Track Day MULTIPLAYER/i)).toBeTruthy();

    const gmapsLink = screen.getByTestId("accepted-navigate-gmaps") as HTMLAnchorElement;
    expect(gmapsLink.href).toContain("https://www.google.com/maps/dir/");
    expect(gmapsLink.target).toBe("_blank");

    await u.click(screen.getByTestId("accepted-navigate-racemaking"));
    expect(onNavigate).toHaveBeenCalledTimes(1);

    await u.click(screen.getByTestId("accepted-later-btn"));
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it("disables Google Maps action cleanly when no authorized destination coordinate exists", () => {
    wrap(
      <AcceptedModal
        payload={{ ...basePayload, googleMapsUrl: null }}
        onNavigate={vi.fn()}
        onGoogleMaps={vi.fn()}
        onLater={vi.fn()}
      />,
    );

    const disabledBtn = screen.getByTestId("accepted-navigate-gmaps-disabled") as HTMLButtonElement;
    expect(disabledBtn.disabled).toBe(true);
  });
});
