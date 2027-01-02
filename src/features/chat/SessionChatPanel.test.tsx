// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "../../../messages/id.json";
import { SessionChatPanel } from "./SessionChatPanel";
import type { SessionChatClient } from "./client";

const wrap = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

function makeMockClient(overrides: Partial<SessionChatClient> = {}): SessionChatClient {
  return {
    getCurrentUserId: vi.fn(async () => "u-me"),
    listMessages: vi.fn(async () => ({
      failed: false,
      messages: [
        {
          id: "m-1",
          sessionId: "s-1",
          senderId: "u-org",
          senderUsername: "org_boss",
          senderAlias: "Captain",
          isOrganizer: true,
          body: "Kumpul di paddock timur jam 06:30.",
          createdAt: "2027-01-02T01:00:00.000Z",
        },
      ],
    })),
    sendMessage: vi.fn(async (_sid, body) => ({
      error: null,
      message: {
        id: "m-2",
        sessionId: "s-1",
        senderId: "u-me",
        senderUsername: "rider_1",
        senderAlias: "Budi",
        isOrganizer: false,
        body,
        createdAt: "2027-01-02T01:05:00.000Z",
      },
    })),
    listThreads: vi.fn(async () => ({ threads: [], failed: false })),
    subscribe: vi.fn((_sid, h) => {
      h.onStatusChange?.(true);
      return () => {};
    }),
    ...overrides,
  };
}

describe("SessionChatPanel", () => {
  it("loads authorized messages, displays organizer badge, and sends new message", async () => {
    const u = userEvent.setup();
    const client = makeMockClient();
    wrap(<SessionChatPanel sessionId="s-1" client={client} />);

    expect(await screen.findByText("Kumpul di paddock timur jam 06:30.")).toBeTruthy();
    expect(screen.getByText("ORGANIZER")).toBeTruthy();

    await u.type(screen.getByTestId("session-chat-input"), "Siap meluncur!");
    await u.click(screen.getByTestId("session-chat-send"));

    await waitFor(() => expect(client.sendMessage).toHaveBeenCalledWith("s-1", "Siap meluncur!"));
    expect(await screen.findByText("Siap meluncur!")).toBeTruthy();
  });

  it("hides composer and shows read-only notice for ended sessions", async () => {
    const client = makeMockClient();
    wrap(<SessionChatPanel sessionId="s-1" readOnly client={client} />);

    expect(await screen.findByText("Kumpul di paddock timur jam 06:30.")).toBeTruthy();
    expect(screen.queryByTestId("session-chat-input")).toBeNull();
    expect(screen.getByText(/Obrolan hanya dapat dibaca/)).toBeTruthy();
  });
});
