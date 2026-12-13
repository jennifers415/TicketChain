// UI tests for the revised mechanism: policy display, eligibility, draw
// entry and status, settlement results, refunds and redemption status.
// Components are rendered with hand-made chain state; no blockchain needed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseEther } from "ethers";
import deployment from "../contracts/TicketResale.json";
import EventOverview from "../components/EventOverview.jsx";
import Marketplace from "../components/Marketplace.jsx";
import Participation from "../components/Participation.jsx";
import MyTickets from "../components/MyTickets.jsx";
import MyDraws from "../components/MyDraws.jsx";
import Credits from "../components/Credits.jsx";

const { organizer: ORG, buyer: SELLER, secondBuyer: B2, thirdBuyer: B3 } = deployment.demoAccounts;
const P = parseEther("0.1");
const NOW = Math.floor(Date.now() / 1000);
const ZERO = "0x0000000000000000000000000000000000000000";

const draw = (extra = {}) => ({
  id: 1n, ticketId: 1n, seller: SELLER, price: P, deadline: NOW + 600, status: 1, requestId: 0n,
  requestedAt: 0, winner: ZERO, randomWord: 0n, entrants: [], myEntry: false, myRefundClaimed: false, ...extra,
});
const ticket = (extra = {}) => ({
  id: 1n, originalPrice: P, owner: SELLER, isSold: true, isListed: false, resalePrice: 0n,
  maxResalePrice: P, redeemed: false, allocation: null, ...extra,
});
const chainWith = (tickets, allocations, extra = {}) => ({
  eventName: "Summer Music Festival", organizer: ORG, maxTickets: 5n, maxMarkupBps: 0n, entryWindow: 60,
  randomnessTimeout: 3600, tickets, allocations, blockNumber: 1, blockTime: NOW, ...extra,
});
const actions = () => ({ onEnter: vi.fn(), onClose: vi.fn(), onDraw: vi.fn(), onExpire: vi.fn() });

afterEach(cleanup);

describe("Event policy display", () => {
  it("shows the 0% baseline as face value only", () => {
    render(<EventOverview state={chainWith([ticket({ isSold: false, owner: ORG })], [])} />);
    // CHANGED: the hero now reads "Face value only" (was "+0% (face value) max") and "Max <cap>".
    expect(screen.getByText("Face value only")).toBeTruthy();
    expect(screen.getByText(/Max 0.1 ETH · random draw/)).toBeTruthy();
  });

  it("shows a 20% policy and its cap", () => {
    const t = ticket({ isSold: false, owner: ORG, maxResalePrice: parseEther("0.12") });
    render(<EventOverview state={chainWith([t], [], { maxMarkupBps: 2000n })} />);
    expect(screen.getByText("Up to +20%")).toBeTruthy();
    expect(screen.getByText(/Max 0.12 ETH · random draw/)).toBeTruthy();
  });
});

describe("Resale draws", () => {
  it("an eligible non-seller can enter an open draw; entry count and escrow are shown", () => {
    const a = draw({ entrants: [B3] });
    const t = ticket({ isListed: true, resalePrice: P, allocation: a });
    const act = actions();
    render(<Marketplace chain={chainWith([t], [a])} account={B2} canTransact busy={false} actions={act} />);
    // CHANGED: draw cards show entrants and escrow as a stat, a status chip and a countdown.
    expect(screen.getByText("1 · 0.1 ETH held")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    expect(screen.getByText(/Closes in/)).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "Entry window remaining" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Enter resale draw for ticket #1 (deposit 0.1 ETH)" }));
    expect(act.onEnter).toHaveBeenCalledWith(t);
  });

  it("the seller sees their listing, not an entry button; an entrant sees their escrow", () => {
    const a = draw({ entrants: [B2], myEntry: true });
    const t = ticket({ isListed: true, resalePrice: P, allocation: a });
    const { rerender } = render(<Marketplace chain={chainWith([t], [a])} account={SELLER} canTransact busy={false} actions={actions()} />);
    expect(screen.getByText("Your listing")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Enter resale draw/ })).toBeNull();
    rerender(<Marketplace chain={chainWith([t], [a])} account={B2} canTransact busy={false} actions={actions()} />);
    // CHANGED: "Entered" is a status chip; the escrowed amount is shown next to it.
    expect(screen.getByText("Entered")).toBeTruthy();
    expect(screen.getByText("0.1 ETH in escrow")).toBeTruthy();
  });

  it("after the deadline anyone can close; while awaiting randomness anyone can trigger the mock draw", () => {
    const act = actions();
    const closed = draw({ deadline: NOW - 1, entrants: [B2, B3] });
    const t1 = ticket({ isListed: true, resalePrice: P, allocation: closed });
    const { rerender } = render(<Marketplace chain={chainWith([t1], [closed])} account={B3} canTransact busy={false} actions={act} />);
    fireEvent.click(screen.getByRole("button", { name: "Close entries & request randomness" }));
    expect(act.onClose).toHaveBeenCalledWith(t1);

    const awaiting = { ...closed, status: 2, requestId: 7n, requestedAt: NOW };
    const t2 = { ...t1, allocation: awaiting };
    rerender(<Marketplace chain={chainWith([t2], [awaiting])} account={B3} canTransact busy={false} actions={act} />);
    // CHANGED: status chip "Awaiting randomness" plus "Entries frozen" (was one combined line).
    expect(screen.getByText("Awaiting randomness")).toBeTruthy();
    expect(screen.getByText("Entries frozen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Draw winner (mock randomness)" }));
    expect(act.onDraw).toHaveBeenCalledWith(awaiting);
  });

  it("settled draws show the winner and how the index was derived", () => {
    const a = draw({ status: 3, entrants: [B2, B3], winner: B3, randomWord: 5n });
    render(<Marketplace chain={chainWith([ticket({ owner: B3 })], [a])} account={B2} canTransact busy={false} actions={actions()} />);
    // CHANGED: results sit in a collapsible "Recent draw results (n)" section, not under a heading.
    const results = screen.getByText("Recent draw results (1)").closest("details");
    expect(within(results).getByText(/out of 2 entrants/)).toBeTruthy();
    expect(within(results).getByText("(entrant index 1 = random word mod 2)")).toBeTruthy();
    expect(within(results).getByText("· Third buyer")).toBeTruthy();
  });
});

describe("Eligibility and refunds", () => {
  const props = { organizer: ORG, canTransact: true, busy: false };

  it("an unregistered wallet is told it cannot buy or enter", () => {
    render(<Participation {...props} account={B2} participant={{ id: null, holdings: 0n, limit: 1n }} allocations={[]} onRefund={vi.fn()} />);
    expect(screen.getByText(/Not registered/)).toBeTruthy();
  });

  it("a registered participant sees their ID and limit status", () => {
    const id = deployment.participants[1].id;
    render(<Participation {...props} account={B2} participant={{ id, holdings: 1n, limit: 1n }} allocations={[]} onRefund={vi.fn()} />);
    expect(screen.getByText("P-002")).toBeTruthy();
    // CHANGED: compact card shows "1 / 1 used" and a "Limit reached" chip (was "1 of 1 · limit reached").
    expect(screen.getByText("1 / 1 used")).toBeTruthy();
    expect(screen.getByText("Limit reached")).toBeTruthy();
  });

  it("pending entries are counted on the eligibility card", () => {
    const a = draw({ entrants: [B2], myEntry: true });
    render(<Participation {...props} account={B2} participant={{ id: deployment.participants[1].id, holdings: 1n, limit: 1n }} allocations={[a]} />);
    expect(within(screen.getByText("Pending entries").parentElement).getByText("1")).toBeTruthy();
  });
});

// CHANGED: refund claiming moved from the eligibility card to the "My draws" tab.
describe("My draws and refunds", () => {
  const props = { blockTime: NOW, randomnessTimeout: 3600, canTransact: true, busy: false };

  it("a losing entrant can claim a refund; the winner cannot", () => {
    const onRefund = vi.fn();
    const a = draw({ status: 3, entrants: [B2, B3], winner: B3, myEntry: true });
    const { rerender } = render(<MyDraws {...props} account={B2} allocations={[a]} onRefund={onRefund} />);
    expect(screen.getByText("Not selected · refund available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Claim refund of 0.1 ETH from draw #1" }));
    expect(onRefund).toHaveBeenCalledWith(a);

    rerender(<MyDraws {...props} account={B3} allocations={[a]} onRefund={onRefund} />);
    expect(screen.getByText("Allocated to you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Claim refund/ })).toBeNull();
  });

  it("a claimed refund is not offered again", () => {
    const a = draw({ status: 3, entrants: [B2, B3], winner: B3, myEntry: true, myRefundClaimed: true });
    render(<MyDraws {...props} account={B2} allocations={[a]} onRefund={vi.fn()} />);
    expect(screen.getByText("Not selected · refunded")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Claim refund/ })).toBeNull();
  });

  it("a failed draw offers a refund to entrants", () => {
    const a = draw({ status: 5, entrants: [B2], myEntry: true });
    render(<MyDraws {...props} account={B2} allocations={[a]} onRefund={vi.fn()} />);
    expect(screen.getByText("Failed · refund available")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Claim refund/ })).toBeTruthy();
  });

  it("the balance card separates proceeds from refundable deposits; withdraw is disabled at zero", () => {
    const a = draw({ status: 3, entrants: [B2, B3], winner: B3, myEntry: true });
    render(<Credits account={B2} credit={0n} allocations={[a]} canTransact busy={false} onWithdraw={vi.fn()} onShowDraws={vi.fn()} />);
    expect(within(screen.getByText("Sale proceeds").parentElement).getByText("0.0 ETH")).toBeTruthy();
    expect(within(screen.getByText("Refundable deposits").parentElement).getByText("0.1 ETH")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Withdraw proceeds" }).disabled).toBe(true);
  });
});

describe("Ticket ownership and redemption status", () => {
  const props = { organizer: ORG, eventName: "Summer Music Festival", maxMarkupBps: 0n, canTransact: true, busy: false, onList: vi.fn(), onCancel: vi.fn() };

  it("a redeemed ticket shows its status and cannot be listed", () => {
    render(<MyTickets {...props} account={SELLER} tickets={[ticket({ redeemed: true })]} />);
    expect(screen.getByText("Redeemed at venue")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "List for resale" })).toBeNull();
  });

  it("a ticket in a draw with entries cannot be cancelled", () => {
    const a = draw({ entrants: [B2] });
    render(<MyTickets {...props} account={SELLER} tickets={[ticket({ isListed: true, resalePrice: P, allocation: a })]} />);
    expect(screen.getByText(/Resale draw open at 0.1 ETH · 1 entry/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel listing" }).disabled).toBe(true);
  });

  it("0% policy offers no above-face-value cap preset", () => {
    render(<MyTickets {...props} account={SELLER} tickets={[ticket()]} />);
    expect(screen.getByRole("button", { name: "Face value" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /\(cap\)/ })).toBeNull();
  });
});
