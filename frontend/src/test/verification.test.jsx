// On-chain verification panel: policy values, raw configuration, ledger
// statuses and owners, copy buttons and the required disclosures.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseEther } from "ethers";
import deployment from "../contracts/TicketResale.json";
import Verification from "../components/Verification.jsx";

const { organizer: ORG, buyer: B1, secondBuyer: B2, thirdBuyer: B3 } = deployment.demoAccounts;
const P = parseEther("0.1");
const ticket = (id, owner, extra = {}) => ({
  id: BigInt(id), originalPrice: P, owner, isSold: owner !== ORG, isListed: false, resalePrice: 0n,
  maxResalePrice: P, redeemed: false, allocation: null, ...extra,
});
const state = (extra = {}) => ({
  organizer: ORG, maxTickets: 5n, maxMarkupBps: 0n, entryWindow: 60, randomnessTimeout: 3600,
  maxPerParticipant: 1n, blockNumber: 42,
  tickets: [
    ticket(1, B1, { isListed: true, resalePrice: P }),
    ticket(2, B2),
    ticket(3, B3, { redeemed: true }),
    ticket(4, ORG),
  ],
  ...extra,
});
const row = (id) => screen.getByText(`#${id}`).closest("tr");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("On-chain verification", () => {
  it("is collapsed by default", () => {
    const { container } = render(<Verification state={state()} account={B1} />);
    expect(container.querySelector("details.verification").open).toBe(false);
  });

  it("shows the policy from contract state, with raw values under advanced details", () => {
    render(<Verification state={state()} account={B1} />);
    expect(within(screen.getByText("Maximum markup").parentElement).getByText("0% (face value only)")).toBeTruthy();
    expect(within(screen.getByText("Entry window").parentElement).getByText("60 s")).toBeTruthy();
    expect(within(screen.getByText("Participant limit").parentElement).getByText("1 ticket or pending entry")).toBeTruthy();

    const advanced = screen.getByText("Advanced details").closest("details");
    expect(within(within(advanced).getByText("maxMarkupBps").parentElement).getByText("0")).toBeTruthy();
    expect(within(within(advanced).getByText("RANDOMNESS_TIMEOUT").parentElement).getByText("3600")).toBeTruthy();
    expect(within(advanced).getByText(deployment.rpcUrl)).toBeTruthy();
  });

  it("shows a non-zero markup as a percentage and its raw basis points", () => {
    render(<Verification state={state({ maxMarkupBps: 2000n })} account={B1} />);
    expect(within(screen.getByText("Maximum markup").parentElement).getByText("20%")).toBeTruthy();
    expect(within(screen.getByText("maxMarkupBps").parentElement).getByText("2000")).toBeTruthy();
  });

  it("labels the ledger with the issued count and shows each ticket's state and owner role", () => {
    render(<Verification state={state()} account={B1} />);
    expect(screen.getByText("· 4 issued")).toBeTruthy();
    expect(screen.getByText("4 issued of 5")).toBeTruthy();

    expect(within(row(1)).getByText("In resale draw · 0.1 ETH").className).toContain("lifecycle-listed");
    expect(within(row(2)).getByText("Owned").className).toContain("lifecycle-owned");
    expect(within(row(3)).getByText("Redeemed").className).toContain("lifecycle-redeemed");
    expect(within(row(4)).getByText("Available").className).toContain("lifecycle-available");

    expect(within(row(1)).getByText("Buyer").className).toBe("owner-role");
    expect(within(row(1)).getByText("· you")).toBeTruthy();
    expect(within(row(1)).getByTitle(B1)).toBeTruthy(); // full address kept in the tooltip
    expect(within(row(4)).getByText("Organizer")).toBeTruthy();
  });

  it("copies the full address, not the shortened one", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<Verification state={state()} account={B1} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy full contract address" })));
    expect(writeText).toHaveBeenCalledWith(deployment.address);
    expect(screen.getByText("Copied")).toBeTruthy();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy full organizer address" })));
    expect(writeText).toHaveBeenLastCalledWith(ORG);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy full randomness coordinator address" })));
    expect(writeText).toHaveBeenLastCalledWith(deployment.randomness.address);
  });

  it("keeps the identity, randomness, off-chain payment and organizer-trust disclosures", () => {
    render(<Verification state={state()} account={B1} />);
    const notes = screen.getByText("Technical assumptions & limitations").closest("details");
    expect(within(notes).getByText(/Not proof of unique people/)).toBeTruthy();
    expect(within(notes).getByText(/Not secure/)).toBeTruthy();
    expect(within(notes).getByText(/cannot be observed or prevented/)).toBeTruthy();
    expect(within(notes).getByText(/Controls the registry and admission/)).toBeTruthy();
  });
});
