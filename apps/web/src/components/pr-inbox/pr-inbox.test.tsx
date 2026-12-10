import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getPrInbox: vi.fn(),
  getPrInboxTeams: vi.fn(),
  setPrInboxTeams: vi.fn(),
}));
vi.mock("@/lib/api-client", () => ({ api }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-current-user", () => ({ useCurrentUser: () => ({ canMutate: true }) }));

import { PrInbox } from "./pr-inbox";

const teams = [{ slug: "acme/int", name: "Integrations", org: "acme" }];

beforeEach(() => {
  vi.clearAllMocks();
  api.getPrInbox.mockResolvedValue({
    viewer: { handles: ["octo"], source: "linked", suggestedHandle: null },
    items: [],
    errors: [],
    fetchedAt: new Date().toISOString(),
  });
});
afterEach(cleanup);

describe("PrInbox review teams", () => {
  it("names the ticked teams next to the viewer's login", async () => {
    api.getPrInboxTeams.mockResolvedValue({ teams, selected: ["acme/int"], unavailable: null });
    render(<PrInbox />);
    expect(await screen.findByText(/Reviewing for @acme\/int/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("edits them in place and closes on save", async () => {
    api.getPrInboxTeams.mockResolvedValue({ teams, selected: [], unavailable: null });
    api.setPrInboxTeams.mockResolvedValue({ selected: ["acme/int"] });
    render(<PrInbox />);
    expect(await screen.findByText(/No review teams/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change review teams" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Integrations/ }));
    api.getPrInboxTeams.mockResolvedValue({ teams, selected: ["acme/int"], unavailable: null });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Reviewing for @acme\/int/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  });
});
