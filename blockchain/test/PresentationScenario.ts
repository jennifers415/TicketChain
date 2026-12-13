// End-to-end demonstration scenarios, plus proof that the rules are enforced
// by the contract itself: some transactions are built by hand (raw calldata,
// fixed gas limit, no frontend, no simulation first) and are still rejected.

import { expect } from "chai";
import { network } from "hardhat";
import { Status, WINDOW, deployMarket, pid } from "./helpers.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;

const PRICE = ethers.parseEther("0.10");
const TOO_HIGH = ethers.parseEther("0.30");
const CAP_20 = ethers.parseEther("0.12"); // the original 20% policy
const GAS_LIMIT = 300_000n; // set explicitly so no gas estimation (simulation) happens first

const coder = ethers.AbiCoder.defaultAbiCoder();
const rawCall = (signature: string, types: string[], values: unknown[]) =>
  ethers.id(signature).slice(0, 10) + coder.encode(types, values).slice(2);
const rawList = (id: bigint, price: bigint) => rawCall("listForResale(uint256,uint256)", ["uint256", "uint256"], [id, price]);
const rawEnter = (id: bigint) => rawCall("enterResaleDraw(uint256)", ["uint256"], [id]);

async function festival(markupBps: bigint) {
  const f = await deployMarket(ethers, { markupBps, maxTickets: 5n });
  for (let i = 0; i < 5; i++) await f.tickets.createTicket(PRICE);
  return f;
}

describe("Demonstration: revised mechanism (0% baseline, three resale buyers)", function () {
  it("runs the full revised demonstration flow", async function () {
    const f = await festival(0n);
    const { tickets, coord, organizer, buyer, unauthorized } = f;
    const entrants = [f.secondBuyer, f.thirdBuyer, f.fourthBuyer];

    // Event policy: resale at face value at most.
    expect(await tickets.maxMarkupBps()).to.equal(0n);
    expect(await tickets.maxResalePrice(1)).to.equal(PRICE);

    // Original holder buys ticket #1; an unregistered wallet cannot.
    await tickets.connect(buyer).buyTicket(1, { value: PRICE });
    await expect(tickets.connect(unauthorized).buyTicket(2, { value: PRICE })).to.be.revertedWith("Not a registered participant");

    // Excessive resale price rejected; face-value listing opens a draw.
    await expect(tickets.connect(buyer).listForResale(1, TOO_HIGH)).to.be.revertedWith("Price above resale cap");
    await tickets.connect(buyer).listForResale(1, PRICE);

    // Three eligible buyers enter; unauthorized and duplicate participation rejected.
    for (const s of entrants) await tickets.connect(s).enterResaleDraw(1, { value: PRICE });
    await expect(tickets.connect(unauthorized).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Not a registered participant");
    await expect(tickets.connect(f.secondBuyer).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Participant limit reached");
    expect(await tickets.totalEscrowed()).to.equal(3n * PRICE);

    // Close, request randomness, fulfil: one winner.
    await time.increase(WINDOW);
    await tickets.closeResaleDraw(1);
    await coord.fulfill(1);
    const a = await tickets.getAllocation(1);
    expect(a.status).to.equal(Status.Settled);
    expect((await tickets.getTicket(1)).owner).to.equal(a.winner);

    // Seller credited; losers refunded.
    expect(await tickets.pendingWithdrawals(buyer.address)).to.equal(PRICE);
    await expect(tickets.connect(buyer).withdraw()).to.changeEtherBalance(ethers, buyer, PRICE);
    const losers = entrants.filter((s) => s.address !== a.winner);
    for (const s of losers) await expect(tickets.connect(s).claimRefund(1)).to.changeEtherBalance(ethers, s, PRICE);
    expect(await tickets.totalEscrowed()).to.equal(0n);

    // Redemption for the winner's participant ID; repeated redemption rejected.
    const winnerPid = await tickets.participantOf(a.winner);
    await tickets.connect(organizer).redeemTicket(1, winnerPid);
    await expect(tickets.connect(organizer).redeemTicket(1, winnerPid)).to.be.revertedWith("Ticket already redeemed");
  });
});

describe("Demonstration: original 20% policy still available", function () {
  it("0.30 ETH rejected, 0.12 ETH accepted, second owner still capped at 0.12", async function () {
    const f = await festival(2000n);
    const { tickets, coord, buyer, secondBuyer } = f;
    await tickets.connect(buyer).buyTicket(1, { value: PRICE });
    await expect(tickets.connect(buyer).listForResale(1, TOO_HIGH)).to.be.revertedWith("Price above resale cap");
    await tickets.connect(buyer).listForResale(1, CAP_20);
    await tickets.connect(secondBuyer).enterResaleDraw(1, { value: CAP_20 });
    await time.increase(WINDOW);
    await tickets.closeResaleDraw(1);
    await coord.fulfill(1);
    expect((await tickets.getTicket(1)).owner).to.equal(secondBuyer.address);
    expect(await tickets.maxResalePrice(1)).to.equal(CAP_20);
    await expect(tickets.connect(secondBuyer).listForResale(1, (CAP_20 * 120n) / 100n)).to.be.revertedWith("Price above resale cap");
  });
});

describe("Bypassing the frontend does not bypass the rules", function () {
  async function boughtFixture() {
    const f = await festival(2000n);
    await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });
    return f;
  }

  it("raw transaction listing at 0.30 ETH is rejected", async function () {
    const { tickets, buyer } = await networkHelpers.loadFixture(boughtFixture);
    await expect(
      buyer.sendTransaction({ to: await tickets.getAddress(), data: rawList(1n, TOO_HIGH), gasLimit: GAS_LIMIT }),
    ).to.be.revertedWith("Price above resale cap");
    expect((await tickets.getTicket(1)).isListed).to.equal(false);
  });

  it("raw transaction one wei above the cap is rejected, at the cap accepted", async function () {
    const { tickets, buyer } = await networkHelpers.loadFixture(boughtFixture);
    const to = await tickets.getAddress();
    await expect(buyer.sendTransaction({ to, data: rawList(1n, CAP_20 + 1n), gasLimit: GAS_LIMIT })).to.be.revertedWith(
      "Price above resale cap",
    );
    await (await buyer.sendTransaction({ to, data: rawList(1n, CAP_20), gasLimit: GAS_LIMIT })).wait();
    expect((await tickets.getTicket(1)).resalePrice).to.equal(CAP_20);
  });

  it("raw transaction cannot enter a draw for less than the listed price", async function () {
    const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(boughtFixture);
    await tickets.connect(buyer).listForResale(1, CAP_20);
    await expect(
      secondBuyer.sendTransaction({ to: await tickets.getAddress(), data: rawEnter(1n), value: PRICE, gasLimit: GAS_LIMIT }),
    ).to.be.revertedWith("Incorrect payment");
  });

  it("raw transaction from an unregistered wallet cannot enter a draw", async function () {
    const { tickets, buyer, unauthorized } = await networkHelpers.loadFixture(boughtFixture);
    await tickets.connect(buyer).listForResale(1, CAP_20);
    await expect(
      unauthorized.sendTransaction({ to: await tickets.getAddress(), data: rawEnter(1n), value: CAP_20, gasLimit: GAS_LIMIT }),
    ).to.be.revertedWith("Not a registered participant");
  });

  it("raw transaction cannot deliver randomness directly to the market", async function () {
    const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(boughtFixture);
    await tickets.connect(buyer).listForResale(1, CAP_20);
    await tickets.connect(secondBuyer).enterResaleDraw(1, { value: CAP_20 });
    await time.increase(WINDOW);
    await tickets.closeResaleDraw(1);
    await expect(
      secondBuyer.sendTransaction({
        to: await tickets.getAddress(),
        data: rawCall("fulfillRandomness(uint256,uint256)", ["uint256", "uint256"], [1n, 0n]),
        gasLimit: GAS_LIMIT,
      }),
    ).to.be.revertedWith("Only coordinator");
    expect(pid("P2")).to.equal(await tickets.participantOf(secondBuyer.address));
  });
});
