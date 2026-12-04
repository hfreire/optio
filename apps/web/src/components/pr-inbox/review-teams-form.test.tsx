import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ getPrInboxTeams: vi.fn(), setPrInboxTeams: vi.fn() }));
vi.mock("@/lib/api-client", () => ({ api }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { ReviewTeamsForm } from "./review-teams-form";

const teams = [
  { slug: "acme/int", name: "Integrations", org: "acme" },
  { slug: "acme/ops", name: "Ops", org: "acme" },
];

const onSaved = vi.fn();
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("ReviewTeamsForm", () => {
  it("lists the teams unchecked by default", async () => {
    api.getPrInboxTeams.mockResolvedValue({ teams, selected: [], unavailable: null });
    render(<ReviewTeamsForm onSaved={onSaved} />);
    const box = await screen.findByRole("checkbox", { name: /Integrations/ });
    expect(box).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Ops/ })).not.toBeChecked();
  });

  it("saves the ticked teams", async () => {
    api.getPrInboxTeams.mockResolvedValue({ teams, selected: ["acme/ops"], unavailable: null });
    api.setPrInboxTeams.mockResolvedValue({ selected: ["acme/ops", "acme/int"] });
    render(<ReviewTeamsForm onSaved={onSaved} />);
    expect(await screen.findByRole("checkbox", { name: /Ops/ })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /Integrations/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.setPrInboxTeams).toHaveBeenCalledWith({ teams: ["acme/ops", "acme/int"] }),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it("shows why the teams can't be listed", async () => {
    api.getPrInboxTeams.mockResolvedValue({
      teams: [],
      selected: [],
      unavailable: { reason: "no_own_token", message: "Add a private GITHUB_TOKEN" },
    });
    render(<ReviewTeamsForm onSaved={onSaved} />);
    expect(await screen.findByText("Add a private GITHUB_TOKEN")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
