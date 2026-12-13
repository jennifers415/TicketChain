// Shared setup for the contract tests.
import { id } from "ethers";
import type { HardhatEthers } from "@nomicfoundation/hardhat-ethers/types";
import type { MockRandomnessCoordinator, TestRandomnessCoordinator } from "../types/ethers-contracts/index.js";

export const WINDOW = 60n; // resale entry window, seconds
// Opaque participant ID: a hash standing in for an off-chain identity credential.
export const pid = (label: string) => id(`ticketchain-participant:${label}`);

// Allocation status enum, mirrors TicketResale.Status.
export const Status = { None: 0n, Open: 1n, AwaitingRandomness: 2n, Settled: 3n, Cancelled: 4n, Failed: 5n };

/**
 * Deploy a coordinator ("mock" or "test") and a market. Signers: 0 organizer, 1 buyer (P1),
 * 2 secondBuyer (P2), 3 unauthorized (not registered), 4 thirdBuyer (P3), 5 fourthBuyer (P4).
 */
export async function deployMarket(
  ethers: HardhatEthers,
  { markupBps = 2000n, maxTickets = 3n, coordinator = "mock" as "mock" | "test", register = true } = {},
) {
  const [organizer, buyer, secondBuyer, unauthorized, thirdBuyer, fourthBuyer] = await ethers.getSigners();
  // Typed as both so tests can call fulfill() (mock) or deliver() (test) on the one they deployed.
  const coord = (
    coordinator === "mock"
      ? await ethers.deployContract("MockRandomnessCoordinator")
      : await ethers.deployContract("TestRandomnessCoordinator")
  ) as unknown as MockRandomnessCoordinator & TestRandomnessCoordinator;
  const tickets = await ethers.deployContract("TicketResale", [
    "ECO 416 Demo Concert",
    maxTickets,
    markupBps,
    WINDOW,
    await coord.getAddress(),
  ]);
  if (register) {
    await tickets.registerParticipant(buyer.address, pid("P1"));
    await tickets.registerParticipant(secondBuyer.address, pid("P2"));
    await tickets.registerParticipant(thirdBuyer.address, pid("P3"));
    await tickets.registerParticipant(fourthBuyer.address, pid("P4"));
  }
  return { tickets, coord, organizer, buyer, secondBuyer, unauthorized, thirdBuyer, fourthBuyer };
}
