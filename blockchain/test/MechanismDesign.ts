// Tests for the revised mechanism: event resale policy, participant
// eligibility, randomized resale draws, randomness handling, escrow and
// settlement, and simulated redemption.
import { expect } from "chai";
import { network } from "hardhat";
import { Status, WINDOW, deployMarket, pid } from "./helpers.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;

const PRICE = ethers.parseEther("0.1");
const TIMEOUT = 3600n;

describe("Mechanism design revision", function () {
  // 0% baseline policy, two tickets: #1 owned by buyer (P1), #2 unsold.
  async function baselineFixture() {
    const f = await deployMarket(ethers, { markupBps: 0n, maxTickets: 2n });
    await f.tickets.createTicket(PRICE);
    await f.tickets.createTicket(PRICE);
    await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });
    return f;
  }

  // Same, but with the test coordinator so tests can choose request IDs and words.
  async function scriptedFixture() {
    const f = await deployMarket(ethers, { markupBps: 0n, maxTickets: 2n, coordinator: "test" });
    await f.tickets.createTicket(PRICE);
    await f.tickets.createTicket(PRICE);
    await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });
    return f;
  }

  // Ticket #1 listed at face value; secondBuyer, thirdBuyer, fourthBuyer entered; window closed.
  async function threeEntrantsFixture() {
    const f = await baselineFixture();
    await f.tickets.connect(f.buyer).listForResale(1, PRICE);
    for (const s of [f.secondBuyer, f.thirdBuyer, f.fourthBuyer]) {
      await f.tickets.connect(s).enterResaleDraw(1, { value: PRICE });
    }
    await time.increase(WINDOW);
    await f.tickets.closeResaleDraw(1);
    return f;
  }

  // Contract balance must always equal escrow + everyone's withdrawable credit.
  async function expectSolvent(f: Awaited<ReturnType<typeof deployMarket>>) {
    const addrs = [f.organizer, f.buyer, f.secondBuyer, f.thirdBuyer, f.fourthBuyer].map((s) => s.address);
    let credits = 0n;
    for (const a of addrs) credits += await f.tickets.pendingWithdrawals(a);
    const balance = await ethers.provider.getBalance(await f.tickets.getAddress());
    expect(balance).to.equal((await f.tickets.totalEscrowed()) + credits);
  }

  describe("Resale policy (event-level, basis points)", function () {
    for (const [bps, label] of [[0n, "0%"], [500n, "5%"], [2000n, "20%"]] as const) {
      it(`${label} policy: cap = original x (1 + ${label}); one wei above is rejected`, async function () {
        const f = await deployMarket(ethers, { markupBps: bps });
        await f.tickets.createTicket(PRICE);
        await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });

        const cap = (PRICE * (10_000n + bps)) / 10_000n;
        expect(await f.tickets.maxMarkupBps()).to.equal(bps);
        expect(await f.tickets.maxResalePrice(1)).to.equal(cap);
        await expect(f.tickets.connect(f.buyer).listForResale(1, cap + 1n)).to.be.revertedWith("Price above resale cap");
        await f.tickets.connect(f.buyer).listForResale(1, cap);
        expect((await f.tickets.getTicket(1)).resalePrice).to.equal(cap);
      });
    }

    it("0% policy still allows resale below face value", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE / 2n);
      expect((await tickets.getTicket(1)).resalePrice).to.equal(PRICE / 2n);
    });

    it("markup does not compound: after a 5% resale the cap is still 5% over the original price", async function () {
      const f = await deployMarket(ethers, { markupBps: 500n });
      await f.tickets.createTicket(PRICE);
      await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });
      const cap = (PRICE * 105n) / 100n;
      await f.tickets.connect(f.buyer).listForResale(1, cap);
      await f.tickets.connect(f.secondBuyer).enterResaleDraw(1, { value: cap });
      await time.increase(WINDOW);
      await f.tickets.closeResaleDraw(1);
      await f.coord.fulfill(1);

      expect(await f.tickets.maxResalePrice(1)).to.equal(cap);
      await expect(f.tickets.connect(f.secondBuyer).listForResale(1, (cap * 105n) / 100n)).to.be.revertedWith("Price above resale cap");
    });

    it("policy cannot be modified after deployment (no setter), and > 100% is rejected", async function () {
      const { tickets, coord } = await networkHelpers.loadFixture(baselineFixture);
      const names: string[] = [];
      tickets.interface.forEachFunction((fn) => names.push(fn.name));
      expect(names.filter((n) => /^set|markup|policy/i.test(n) && n !== "maxMarkupBps")).to.deep.equal([]);
      await expect(
        ethers.deployContract("TicketResale", ["X", 1, 10_001, WINDOW, await coord.getAddress()]),
      ).to.be.revertedWith("Markup above 100%");
    });
  });

  describe("Participant eligibility", function () {
    it("unregistered wallet cannot buy or enter a draw", async function () {
      const { tickets, buyer, unauthorized } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.connect(unauthorized).buyTicket(2, { value: PRICE })).to.be.revertedWith("Not a registered participant");
      await tickets.connect(buyer).listForResale(1, PRICE);
      await expect(tickets.connect(unauthorized).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Not a registered participant");
    });

    it("a participant cannot register a second wallet, and a wallet cannot be re-registered", async function () {
      const { tickets, buyer, unauthorized } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.registerParticipant(unauthorized.address, pid("P1"))).to.be.revertedWith("Participant already has a wallet");
      await expect(tickets.registerParticipant(buyer.address, pid("NEW"))).to.be.revertedWith("Wallet already registered");
      await expect(tickets.registerParticipant(unauthorized.address, ethers.ZeroHash)).to.be.revertedWith("Invalid participant ID");
    });

    it("only the organizer can register participants", async function () {
      const { tickets, buyer, unauthorized } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.connect(buyer).registerParticipant(unauthorized.address, pid("X"))).to.be.revertedWith("Only organizer");
    });

    it("duplicate entry by the same participant is rejected", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      // The participant limit (one pending entry) blocks a second entry before the duplicate check.
      await expect(tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Participant limit reached");
      expect(await tickets.hasEntered(1, pid("P2"))).to.equal(true);
    });

    it("one ticket per participant: a holder cannot buy a second ticket or enter a draw", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.connect(buyer).buyTicket(2, { value: PRICE })).to.be.revertedWith("Participant limit reached");
      await tickets.connect(secondBuyer).buyTicket(2, { value: PRICE });
      await tickets.connect(secondBuyer).listForResale(2, PRICE);
      await expect(tickets.connect(buyer).enterResaleDraw(2, { value: PRICE })).to.be.revertedWith("Participant limit reached");
    });

    it("pending entries count: a participant cannot enter two simultaneous draws", async function () {
      const { tickets, buyer, secondBuyer, thirdBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(secondBuyer).buyTicket(2, { value: PRICE });
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).listForResale(2, PRICE);

      await tickets.connect(thirdBuyer).enterResaleDraw(1, { value: PRICE });
      await expect(tickets.connect(thirdBuyer).enterResaleDraw(2, { value: PRICE })).to.be.revertedWith("Participant limit reached");
      // ...nor buy while an entry is pending (no unsold tickets here, so check the counter).
      expect(await tickets.holdings(pid("P3"))).to.equal(1n);
    });

    it("a losing entrant regains eligibility after claiming the refund", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await f.coord.fulfill(1);
      const a = await f.tickets.getAllocation(1);
      const loser = [f.secondBuyer, f.thirdBuyer, f.fourthBuyer].find((s) => s.address !== a.winner)!;
      const loserPid = await f.tickets.participantOf(loser.address);
      expect(await f.tickets.holdings(loserPid)).to.equal(1n);
      await f.tickets.connect(loser).claimRefund(1);
      expect(await f.tickets.holdings(loserPid)).to.equal(0n);
      await f.tickets.connect(loser).buyTicket(2, { value: PRICE }); // now allowed
    });
  });

  describe("Randomized resale allocation", function () {
    it("zero entrants: closing ends the draw, the ticket stays with the seller and can be relisted", async function () {
      const { tickets, coord, buyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      await time.increase(WINDOW);
      await expect(tickets.closeResaleDraw(1)).to.emit(tickets, "ListingCancelled");
      expect((await tickets.getAllocation(1)).status).to.equal(Status.Cancelled);
      expect(await coord.requestCount()).to.equal(0n); // no randomness requested
      const t = await tickets.getTicket(1);
      expect(t.owner).to.equal(buyer.address);
      expect(t.isListed).to.equal(false);
      await tickets.connect(buyer).listForResale(1, PRICE);
    });

    it("one entrant: that entrant wins", async function () {
      const { tickets, coord, buyer, secondBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await coord.fulfill(1);
      expect((await tickets.getTicket(1)).owner).to.equal(secondBuyer.address);
    });

    it("multiple entrants: the winner is entrants[randomWord % n], chosen without seller input", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      expect((await f.tickets.getAllocation(1)).status).to.equal(Status.AwaitingRandomness);
      await expect(f.coord.fulfill(1)).to.emit(f.tickets, "AllocationSettled");

      const a = await f.tickets.getAllocation(1);
      expect(a.status).to.equal(Status.Settled);
      expect(a.entrants.length).to.equal(3);
      expect(a.winner).to.equal(a.entrants[Number(a.randomWord % 3n)]);
      expect((await f.tickets.getTicket(1)).owner).to.equal(a.winner);
    });

    it("a chosen random word selects the corresponding entrant (test coordinator)", async function () {
      const { tickets, coord, buyer, secondBuyer, thirdBuyer, fourthBuyer } = await networkHelpers.loadFixture(scriptedFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      for (const s of [secondBuyer, thirdBuyer, fourthBuyer]) await tickets.connect(s).enterResaleDraw(1, { value: PRICE });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await coord.deliver(await tickets.getAddress(), 1, 3n * 1000n + 2n); // index 2
      expect((await tickets.getTicket(1)).owner).to.equal(fourthBuyer.address);
    });

    it("entries after the deadline are rejected; closing before the deadline is rejected", async function () {
      const { tickets, buyer, secondBuyer, thirdBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      await expect(tickets.closeResaleDraw(1)).to.be.revertedWith("Entry window still open");
      await time.increase(WINDOW);
      await expect(tickets.connect(thirdBuyer).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Entry window closed");
    });

    it("after closing, the entrant set is frozen", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await f.tickets.registerParticipant(f.unauthorized.address, pid("P5"));
      await expect(f.tickets.connect(f.unauthorized).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Entry window closed");
      expect((await f.tickets.getAllocation(1)).entrants.length).to.equal(3);
    });

    it("listing cannot be changed or cancelled after the first entry", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      await expect(tickets.connect(buyer).listForResale(1, PRICE / 2n)).to.be.revertedWith("Already listed");
      await expect(tickets.connect(buyer).cancelListing(1)).to.be.revertedWith("Entries already received");
    });

    it("seller cannot cancel or re-close while awaiting randomness (no reroll)", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.tickets.connect(f.buyer).cancelListing(1)).to.be.revertedWith("Draw already closed");
      await expect(f.tickets.closeResaleDraw(1)).to.be.revertedWith("Draw already closed");
      expect(await f.coord.requestCount()).to.equal(1n);
    });

    it("only the coordinator can deliver randomness", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.tickets.connect(f.buyer).fulfillRandomness(1, 0)).to.be.revertedWith("Only coordinator");
      await expect(f.tickets.connect(f.organizer).fulfillRandomness(1, 0)).to.be.revertedWith("Only coordinator");
    });

    it("the mock coordinator fulfils each request once and takes no caller-supplied value", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.coord.fulfill(99)).to.be.revertedWith("Unknown request");
      await f.coord.fulfill(1);
      await expect(f.coord.fulfill(1)).to.be.revertedWith("Already fulfilled");
      expect(f.coord.interface.getFunction("fulfill")!.inputs.length).to.equal(1); // request ID only
    });

    it("unknown, stale and repeated callbacks are ignored without changing state", async function () {
      const { tickets, coord, buyer, secondBuyer, thirdBuyer } = await networkHelpers.loadFixture(scriptedFixture);
      const addr = await tickets.getAddress();
      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      await tickets.connect(thirdBuyer).enterResaleDraw(1, { value: PRICE });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);

      await expect(coord.deliver(addr, 42, 0)).to.emit(tickets, "RandomnessIgnored").withArgs(42n); // unknown ID
      expect((await tickets.getAllocation(1)).status).to.equal(Status.AwaitingRandomness);

      await coord.deliver(addr, 1, 0); // index 0 -> secondBuyer
      expect((await tickets.getTicket(1)).owner).to.equal(secondBuyer.address);

      await expect(coord.deliver(addr, 1, 1)).to.emit(tickets, "RandomnessIgnored"); // repeat with a "better" word
      const a = await tickets.getAllocation(1);
      expect(a.winner).to.equal(secondBuyer.address);
      expect(a.randomWord).to.equal(0n);
      expect((await tickets.getTicket(1)).owner).to.equal(secondBuyer.address);
    });

    it("the old direct resale purchase cannot be called (raw calldata to buyResaleTicket)", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(baselineFixture);
      await tickets.connect(buyer).listForResale(1, PRICE);
      const data = ethers.id("buyResaleTicket(uint256)").slice(0, 10) + ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [1n]).slice(2);
      await expect(
        secondBuyer.sendTransaction({ to: await tickets.getAddress(), data, value: PRICE, gasLimit: 300_000n }),
      ).to.revert(ethers);
      expect((await tickets.getTicket(1)).owner).to.equal(buyer.address);
    });

    it("randomness timeout: the draw fails, ticket stays with seller, all entrants refunded, late randomness ignored", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.tickets.expireResaleDraw(1)).to.be.revertedWith("Randomness not timed out");
      await time.increase(TIMEOUT);
      await expect(f.tickets.expireResaleDraw(1)).to.emit(f.tickets, "AllocationFailed").withArgs(1n);
      await expect(f.tickets.expireResaleDraw(1)).to.be.revertedWith("Not awaiting randomness");

      await expect(f.coord.fulfill(1)).to.emit(f.tickets, "RandomnessIgnored");
      const t = await f.tickets.getTicket(1);
      expect(t.owner).to.equal(f.buyer.address);
      expect(t.isListed).to.equal(false);

      for (const s of [f.secondBuyer, f.thirdBuyer, f.fourthBuyer]) {
        await expect(f.tickets.connect(s).claimRefund(1)).to.changeEtherBalance(ethers, s, PRICE);
      }
      expect(await f.tickets.totalEscrowed()).to.equal(0n);
      await expectSolvent(f);
    });
  });

  describe("Escrow and settlement", function () {
    it("winner gets the ticket, seller is credited the price, losers recover full deposits", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      expect(await f.tickets.totalEscrowed()).to.equal(3n * PRICE);
      await expectSolvent(f);

      await f.coord.fulfill(1);
      const a = await f.tickets.getAllocation(1);
      expect(await f.tickets.pendingWithdrawals(f.buyer.address)).to.equal(PRICE);
      expect(await f.tickets.totalEscrowed()).to.equal(2n * PRICE);
      await expectSolvent(f);

      const winner = [f.secondBuyer, f.thirdBuyer, f.fourthBuyer].find((s) => s.address === a.winner)!;
      const losers = [f.secondBuyer, f.thirdBuyer, f.fourthBuyer].filter((s) => s.address !== a.winner);
      for (const s of losers) {
        await expect(f.tickets.connect(s).claimRefund(1)).to.changeEtherBalances(ethers, [s, f.tickets], [PRICE, -PRICE]);
        await expect(f.tickets.connect(s).claimRefund(1)).to.be.revertedWith("Refund already claimed");
      }
      await expect(f.tickets.connect(winner).claimRefund(1)).to.be.revertedWith("Winner has no refund");
      expect(await f.tickets.totalEscrowed()).to.equal(0n);
      await expectSolvent(f);
    });

    it("refunds cannot be claimed before the draw finishes, or by non-entrants", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.tickets.connect(f.secondBuyer).claimRefund(1)).to.be.revertedWith("Draw not finished");
      await f.coord.fulfill(1);
      await expect(f.tickets.connect(f.unauthorized).claimRefund(1)).to.be.revertedWith("Did not enter");
      await expect(f.tickets.connect(f.buyer).claimRefund(1)).to.be.revertedWith("Did not enter"); // seller
    });

    it("organizer and entrants cannot reach escrowed funds through withdraw()", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      // Organizer's only credit is the primary sale of ticket #1.
      await expect(f.tickets.connect(f.organizer).withdraw()).to.changeEtherBalance(ethers, f.organizer, PRICE);
      await expect(f.tickets.connect(f.organizer).withdraw()).to.be.revertedWith("Nothing to withdraw");
      await expect(f.tickets.connect(f.organizer).claimRefund(1)).to.be.revertedWith("Draw not finished");
      await expect(f.tickets.connect(f.secondBuyer).withdraw()).to.be.revertedWith("Nothing to withdraw");
      expect(await f.tickets.totalEscrowed()).to.equal(3n * PRICE);
      await expectSolvent(f);
    });

    it("concurrent draws keep separate, correct accounting", async function () {
      const f = await networkHelpers.loadFixture(baselineFixture);
      await f.tickets.connect(f.secondBuyer).buyTicket(2, { value: PRICE });
      await f.tickets.connect(f.buyer).listForResale(1, PRICE);
      await f.tickets.connect(f.secondBuyer).listForResale(2, PRICE / 2n);
      await f.tickets.connect(f.thirdBuyer).enterResaleDraw(1, { value: PRICE });
      await f.tickets.connect(f.fourthBuyer).enterResaleDraw(2, { value: PRICE / 2n });
      expect(await f.tickets.totalEscrowed()).to.equal(PRICE + PRICE / 2n);
      await expectSolvent(f);

      await time.increase(WINDOW);
      await f.tickets.closeResaleDraw(2);
      await f.tickets.closeResaleDraw(1);
      await f.coord.fulfill(2); // request 2 belongs to ticket #1's draw (closed second)
      expect((await f.tickets.getTicket(1)).owner).to.equal(f.thirdBuyer.address);
      expect((await f.tickets.getTicket(2)).owner).to.equal(f.secondBuyer.address); // not yet settled
      await f.coord.fulfill(1);
      expect((await f.tickets.getTicket(2)).owner).to.equal(f.fourthBuyer.address);

      expect(await f.tickets.pendingWithdrawals(f.buyer.address)).to.equal(PRICE);
      expect(await f.tickets.pendingWithdrawals(f.secondBuyer.address)).to.equal(PRICE / 2n);
      expect(await f.tickets.totalEscrowed()).to.equal(0n);
      await expectSolvent(f);
    });

    it("reentrant claimRefund() cannot be paid twice", async function () {
      const { tickets, coord, buyer, secondBuyer } = await networkHelpers.loadFixture(scriptedFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker", [await tickets.getAddress()]);
      const attackerAddr = await attacker.getAddress();
      await tickets.registerParticipant(attackerAddr, pid("ATTACKER"));

      await tickets.connect(buyer).listForResale(1, PRICE);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE });
      await attacker.enterResaleDraw(1, { value: PRICE });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await coord.deliver(await tickets.getAddress(), 1, 0); // secondBuyer wins, attacker loses

      // Contract also holds the organizer's credit (PRICE) and the seller's (PRICE).
      await expect(attacker.attackRefund(1)).to.changeEtherBalances(ethers, [attackerAddr, tickets], [PRICE, -PRICE]);
      expect(await attacker.reentryAttempts()).to.equal(1n);
      expect(await attacker.reentrySucceeded()).to.equal(false);
      expect(await tickets.totalEscrowed()).to.equal(0n);
    });
  });

  describe("Simulated redemption", function () {
    it("organizer (as admission verifier) redeems for the owner's participant ID, once", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.connect(buyer).redeemTicket(1, pid("P1"))).to.be.revertedWith("Only organizer");
      await expect(tickets.redeemTicket(1, pid("P2"))).to.be.revertedWith("Participant does not hold this ticket");
      await expect(tickets.redeemTicket(1, pid("P1"))).to.emit(tickets, "TicketRedeemed").withArgs(1n, pid("P1"));
      expect((await tickets.getTicket(1)).redeemed).to.equal(true);
      await expect(tickets.redeemTicket(1, pid("P1"))).to.be.revertedWith("Ticket already redeemed");
    });

    it("redeemed tickets cannot be resold; unsold tickets cannot be redeemed", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(baselineFixture);
      await expect(tickets.redeemTicket(2, pid("P1"))).to.be.revertedWith("Ticket not purchased yet");
      await tickets.redeemTicket(1, pid("P1"));
      await expect(tickets.connect(buyer).listForResale(1, PRICE)).to.be.revertedWith("Ticket already redeemed");
    });

    it("a ticket in an active draw cannot be redeemed; after resale only the new holder can redeem", async function () {
      const f = await networkHelpers.loadFixture(threeEntrantsFixture);
      await expect(f.tickets.redeemTicket(1, pid("P1"))).to.be.revertedWith("Ticket in a resale draw");
      await f.coord.fulfill(1);
      const winnerPid = await f.tickets.participantOf((await f.tickets.getTicket(1)).owner);
      await expect(f.tickets.redeemTicket(1, pid("P1"))).to.be.revertedWith("Participant does not hold this ticket");
      await f.tickets.redeemTicket(1, winnerPid);
    });
  });
});
