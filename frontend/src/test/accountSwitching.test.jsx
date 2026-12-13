// Regression tests: switching MetaMask accounts must update TicketChain
// without a page reload or reconnect, and transactions must be signed by the
// newly selected account.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { parseEther } from "ethers";
import { FakeEthereum } from "./fakeEthereum.js";
import deployment from "../contracts/TicketResale.json";

const { organizer: ORG, buyer: ACC1, secondBuyer: ACC2 } = deployment.demoAccounts;

// Chain data is stubbed per account; the wallet handling is real.
const contractMocks = vi.hoisted(() => ({
  loadChainState: vi.fn(),
  getSignerContract: vi.fn(),
  staticCalls: [],
}));

vi.mock("../lib/contract.js", async (importOriginal) => {
  const real = await importOriginal();
  const staticCallFor = (method) => ({
    staticCall: async (...args) => {
      contractMocks.staticCalls.push({ method, from: args.at(-1)?.from });
    },
  });
  return {
    ...real,
    loadChainState: contractMocks.loadChainState,
    getSignerContract: contractMocks.getSignerContract,
    readContract: new Proxy({}, { get: (_, method) => staticCallFor(method) }),
  };
});

const { useWallet } = await import("../hooks/useWallet.js");
const { default: App } = await import("../App.jsx");
const real = await vi.importActual("../lib/contract.js");

const P = parseEther("0.1");
const CAP = parseEther("0.12");
const ticket = (id, owner, extra = {}) => ({
  id: BigInt(id),
  originalPrice: P,
  owner,
  isSold: owner !== ORG,
  isListed: false,
  resalePrice: 0n,
  maxResalePrice: CAP,
  redeemed: false,
  allocation: null,
  ...extra,
});
// ACC1 owns #1 (in an open resale draw at 0.12, no entries yet), ACC2 owns #2;
// ACC1 has 0.12 ETH credit. The draw closes far in the future.
const DRAW_1 = {
  id: 1n, ticketId: 1n, seller: ACC1, price: CAP, deadline: 4_000_000_000, status: 1,
  requestId: 0n, requestedAt: 0, winner: "0x0000000000000000000000000000000000000000",
  randomWord: 0n, entrants: [], myEntry: false, myRefundClaimed: false,
};
const TICKETS = [
  ticket(1, ACC1, { isListed: true, resalePrice: CAP, allocation: DRAW_1 }),
  ticket(2, ACC2),
  ticket(3, ORG),
];
const CREDITS = { [ACC1]: CAP, [ACC2]: parseEther("0.05") };
const stateFor = (account) => ({
  eventName: "Summer Music Festival",
  organizer: ORG,
  maxTickets: 5n,
  maxMarkupBps: 2000n,
  entryWindow: 60,
  randomnessTimeout: 3600,
  tickets: TICKETS,
  allocations: [DRAW_1],
  participant: { id: account ? "0x" + "ab".repeat(32) : null, holdings: 1n, limit: 1n },
  credit: account ? (CREDITS[account] ?? 0n) : 0n,
  account,
  blockNumber: 10,
  blockTime: 1_700_000_000,
});

let eth;
beforeEach(() => {
  eth = new FakeEthereum({ accounts: [ACC1, ACC2] });
  window.ethereum = eth;
  contractMocks.staticCalls.length = 0;
  contractMocks.loadChainState.mockReset().mockImplementation(async (a) => stateFor(a));
  contractMocks.getSignerContract.mockReset().mockImplementation(async (a) => ({
    withdraw: async () => ({ hash: "0x" + "cd".repeat(32), wait: async () => ({ blockNumber: 11 }) }),
    signerAddress: a,
  }));
});
afterEach(() => {
  cleanup();
  delete window.ethereum;
  vi.useRealTimers();
});

const header = () => document.querySelector(".account")?.textContent ?? "";
const section = (title) => screen.getByRole("heading", { name: title }).closest("section");
// CHANGED: the page now has Marketplace / My tickets / My draws tabs; only the active tab is rendered.
const openTab = (name) => fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));

describe("useWallet", () => {
  it("updates the account when MetaMask emits accountsChanged", async () => {
    const { result } = renderHook(() => useWallet());
    await waitFor(() => expect(result.current.account).toBe(ACC1));

    act(() => eth.switchAccount(ACC2));
    await waitFor(() => expect(result.current.account).toBe(ACC2));
  });

  it("unsubscribes its listeners on unmount (no leaks across remounts)", async () => {
    const { unmount } = renderHook(() => useWallet());
    await waitFor(() => expect(eth.listenerCount("accountsChanged")).toBe(1));
    unmount();
    expect(eth.listenerCount("accountsChanged")).toBe(0);
  });

  it("picks up an account switch even if the event is missed (window focus)", async () => {
    const { result } = renderHook(() => useWallet());
    await waitFor(() => expect(result.current.account).toBe(ACC1));

    eth.switchAccount(ACC2, { silent: true });
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.account).toBe(ACC2));
  });

  it("picks up an account switch even if the event is missed (periodic re-check)", async () => {
    const { result } = renderHook(() => useWallet());
    await waitFor(() => expect(result.current.account).toBe(ACC1));

    eth.switchAccount(ACC2, { silent: true });
    await waitFor(() => expect(result.current.account).toBe(ACC2), { timeout: 4000 });
  });
});

describe("getSignerContract", () => {
  it("signs with the requested account, not whichever MetaMask lists first", async () => {
    // MetaMask currently lists ACC2 first, but the app asks for ACC1.
    eth.switchAccount(ACC2, { silent: true });
    const c = await real.getSignerContract(ACC1);
    expect(await c.runner.getAddress()).toBe(ACC1);

    await c.runner.sendUncheckedTransaction({ to: deployment.address, data: "0x", gasLimit: 100000n });
    expect(eth.sent.at(-1).from.toLowerCase()).toBe(ACC1.toLowerCase());
  });

  it("refuses an account that MetaMask has not authorized", async () => {
    await expect(real.getSignerContract(ORG)).rejects.toThrow();
  });
});

// CHANGED: the "Payment credits" card is now "Your balance" and its button reads "Withdraw proceeds".
describe("App: switching accounts", () => {
  it("updates address, role, owned tickets, credits and marketplace actions", async () => {
    render(<App />);
    await waitFor(() => expect(header()).toContain("Buyer"));
    await waitFor(() => expect(within(section("Your balance")).getByText("0.12 ETH")).toBeTruthy());
    expect(within(section("Resale draws")).getByText("Your listing")).toBeTruthy();
    openTab("My tickets");
    expect(within(section("My tickets")).getByText("Ticket #1")).toBeTruthy();

    act(() => eth.switchAccount(ACC2));

    await waitFor(() => expect(header()).toContain("Second buyer"));
    expect(header()).toContain(ACC2.slice(0, 6));
    await waitFor(() => expect(within(section("Your balance")).getByText("0.05 ETH")).toBeTruthy());
    const mine = within(section("My tickets"));
    expect(mine.getByText("Ticket #2")).toBeTruthy();
    expect(mine.queryByText("Ticket #1")).toBeNull();
    // CHANGED: the direct "Buy" button was replaced by entering the resale draw.
    openTab("Marketplace");
    expect(
      within(section("Resale draws")).getByRole("button", { name: "Enter resale draw for ticket #1 (deposit 0.12 ETH)" }),
    ).toBeTruthy();
    expect(contractMocks.loadChainState).toHaveBeenLastCalledWith(ACC2);
  });

  it("never shows the previous account's credit while the new account loads", async () => {
    render(<App />);
    await waitFor(() => expect(within(section("Your balance")).getByText("0.12 ETH")).toBeTruthy());

    // Make the reload for ACC2 hang so we can inspect the in-between state.
    let release;
    contractMocks.loadChainState.mockImplementation(
      (a) => new Promise((resolve) => (release = () => resolve(stateFor(a)))),
    );
    act(() => eth.switchAccount(ACC2));
    await waitFor(() => expect(header()).toContain("Second buyer"));

    const credits = section("Your balance");
    expect(within(credits).queryByText("0.12 ETH")).toBeNull();
    expect(within(credits).getByRole("button", { name: "Withdraw proceeds" }).disabled).toBe(true);

    await act(async () => release());
    await waitFor(() => expect(within(section("Your balance")).getByText("0.05 ETH")).toBeTruthy());
  });

  it("signs the next transaction with the newly selected account", async () => {
    render(<App />);
    await waitFor(() => expect(header()).toContain("Buyer"));

    act(() => eth.switchAccount(ACC2));
    await waitFor(() => expect(within(section("Your balance")).getByText("0.05 ETH")).toBeTruthy());

    fireEvent.click(within(section("Your balance")).getByRole("button", { name: "Withdraw proceeds" }));
    await waitFor(() => expect(document.querySelector(".tx")?.textContent).toContain("Confirmed"));

    expect(contractMocks.staticCalls.at(-1)).toEqual({ method: "withdraw", from: ACC2 });
    // CHANGED: the signer helper now also names the target contract ("market" or "randomness").
    expect(contractMocks.getSignerContract).toHaveBeenLastCalledWith(ACC2, "market");
  });

  it("does not sign with a stale account if MetaMask switched without an event", async () => {
    render(<App />);
    await waitFor(() => expect(within(section("Your balance")).getByText("0.12 ETH")).toBeTruthy());

    eth.switchAccount(ACC2, { silent: true }); // UI still thinks ACC1 is selected
    fireEvent.click(within(section("Your balance")).getByRole("button", { name: "Withdraw proceeds" }));

    // Nothing may be signed for ACC1, and the page must catch up to ACC2.
    await waitFor(() => expect(header()).toContain("Second buyer"));
    expect(contractMocks.getSignerContract).not.toHaveBeenCalledWith(ACC1);
    expect(contractMocks.staticCalls.find((c) => c.from === ACC1)).toBeUndefined();
  });
});
