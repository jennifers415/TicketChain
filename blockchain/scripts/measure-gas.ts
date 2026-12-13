// Measures gas used per step of one full resale-draw lifecycle on an in-process Hardhat network.
// Usage: npx hardhat run scripts/measure-gas.ts (optional env: RESALE_MARKUP_BPS, default 0).
// Gas units only; no fiat cost is estimated.
import { network } from "hardhat";

const { ethers } = await network.create();
const [organizer, seller, b2, b3, b4] = await ethers.getSigners();
const MARKUP_BPS = BigInt(process.env.RESALE_MARKUP_BPS ?? "0");
const PRICE = ethers.parseEther("0.1");
const RESALE = (PRICE * (10_000n + MARKUP_BPS)) / 10_000n;

const coordinator = await ethers.deployContract("MockRandomnessCoordinator", [], organizer);
const market = await ethers.deployContract(
  "TicketResale",
  ["Summer Music Festival", 5, MARKUP_BPS, 60, await coordinator.getAddress()],
  organizer,
);

const gas: [string, bigint][] = [];
async function record(step: string, tx: Promise<{ wait: () => Promise<{ gasUsed: bigint } | null> }>) {
  const receipt = await (await tx).wait();
  gas.push([step, receipt!.gasUsed]);
}

await record("createTicket", market.createTicket(PRICE));
const participants = [seller, b2, b3, b4];
for (const [i, w] of participants.entries()) {
  await record(`registerParticipant (#${i + 1})`, market.registerParticipant(w.address, ethers.id("p" + i)));
}
await record("buyTicket", market.connect(seller).buyTicket(1, { value: PRICE }));
await record("listForResale (opens draw)", market.connect(seller).listForResale(1, RESALE));
await record("enterResaleDraw (1st entry)", market.connect(b2).enterResaleDraw(1, { value: RESALE }));
await record("enterResaleDraw (2nd entry)", market.connect(b3).enterResaleDraw(1, { value: RESALE }));
await record("enterResaleDraw (3rd entry)", market.connect(b4).enterResaleDraw(1, { value: RESALE }));
await ethers.provider.send("evm_increaseTime", [61]);
await ethers.provider.send("evm_mine", []);
await record("closeResaleDraw (requests randomness)", market.closeResaleDraw(1));
const { requestId } = await market.getAllocation(1);
await record("fulfill (mock randomness, settles draw)", coordinator.fulfill(requestId));
const { winner } = await market.getAllocation(1);
const loser = [b2, b3, b4].find((x) => x.address !== winner)!;
await record("claimRefund", market.connect(loser).claimRefund(1));
await record("withdraw (seller)", market.connect(seller).withdraw());
await record("redeemTicket (admission)", market.connect(organizer).redeemTicket(1, ethers.id("p" + participants.findIndex((x) => x.address === winner))));

console.log(`Gas used per step (markup ${MARKUP_BPS} bps, resale price ${ethers.formatEther(RESALE)} ETH)`);
for (const [step, used] of gas) console.log(step.padEnd(42), used.toString());
