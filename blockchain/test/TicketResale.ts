// Regression suite: the original TicketResale behaviours, adapted to the
// revised mechanism. Expectations that changed are marked "CHANGED" with the
// reason. New mechanism behaviour is tested in MechanismDesign.ts.
import { expect } from "chai";
import { network } from "hardhat";
import { WINDOW, deployMarket, pid } from "./helpers.js";

const { ethers, networkHelpers } = await network.create();
const { time } = networkHelpers;

// All amounts are in wei. This suite uses the original 20% policy (2000 bps).
const PRICE = ethers.parseEther("1"); //            1.0 ETH original price
const BELOW = ethers.parseEther("0.8"); //          below original
const MARKUP_10 = ethers.parseEther("1.1"); //      +10%
const CAP = ethers.parseEther("1.2"); //            +20% (exact cap)
const OVER_CAP = CAP + 1n; //                       one wei above the cap
const MAX_TICKETS = 3n;

describe("TicketResale (regression, 20% policy)", function () {
  async function deployFixture() {
    return deployMarket(ethers, { markupBps: 2000n, maxTickets: MAX_TICKETS });
  }

  // Ticket #1 created and bought by `buyer`.
  async function purchasedFixture() {
    const f = await deployFixture();
    await f.tickets.connect(f.organizer).createTicket(PRICE);
    await f.tickets.connect(f.buyer).buyTicket(1, { value: PRICE });
    return f;
  }

  // Ticket #1 bought by `buyer` and listed at the 20% cap (draw open).
  async function listedFixture() {
    const f = await purchasedFixture();
    await f.tickets.connect(f.buyer).listForResale(1, CAP);
    return f;
  }

  // Ticket #1 resold from `buyer` to `secondBuyer` (sole entrant of the draw).
  async function resoldFixture() {
    const f = await listedFixture();
    await f.tickets.connect(f.secondBuyer).enterResaleDraw(1, { value: CAP });
    await time.increase(WINDOW);
    await f.tickets.closeResaleDraw(1);
    await f.coord.fulfill(1);
    return f;
  }

  describe("1-2. Ticket creation", function () {
    it("1. organizer successfully creates a ticket", async function () {
      const { tickets, organizer } = await networkHelpers.loadFixture(deployFixture);

      await expect(tickets.connect(organizer).createTicket(PRICE))
        .to.emit(tickets, "TicketCreated")
        .withArgs(1n, PRICE);

      const t = await tickets.getTicket(1);
      expect(t.id).to.equal(1n);
      expect(t.originalPrice).to.equal(PRICE);
      expect(t.owner).to.equal(organizer.address);
      expect(t.isSold).to.equal(false);
      expect(t.isListed).to.equal(false);
      expect(t.resalePrice).to.equal(0n);
      expect(t.redeemed).to.equal(false);
      expect(t.allocationId).to.equal(0n);
      expect(await tickets.ticketCount()).to.equal(1n);
    });

    it("2. unauthorized user cannot create tickets", async function () {
      const { tickets, unauthorized } = await networkHelpers.loadFixture(deployFixture);
      await expect(tickets.connect(unauthorized).createTicket(PRICE)).to.be.revertedWith("Only organizer");
      expect(await tickets.ticketCount()).to.equal(0n);
    });

    it("organizer cannot exceed the ticket limit", async function () {
      const { tickets } = await networkHelpers.loadFixture(deployFixture);
      for (let i = 0n; i < MAX_TICKETS; i++) await tickets.createTicket(PRICE);
      await expect(tickets.createTicket(PRICE)).to.be.revertedWith("All tickets created");
    });
  });

  describe("3-4. Original purchase", function () {
    it("3. registered buyer successfully purchases an original ticket", async function () {
      const { tickets, organizer, buyer } = await networkHelpers.loadFixture(deployFixture);
      await tickets.createTicket(PRICE);

      const tx = tickets.connect(buyer).buyTicket(1, { value: PRICE });
      await expect(tx).to.emit(tickets, "TicketPurchased").withArgs(1n, buyer.address, PRICE);
      await expect(tx).to.changeEtherBalances(ethers, [buyer, tickets], [-PRICE, PRICE]);

      const t = await tickets.getTicket(1);
      expect(t.owner).to.equal(buyer.address);
      expect(t.isSold).to.equal(true);
      expect(await tickets.pendingWithdrawals(organizer.address)).to.equal(PRICE);
      expect(await tickets.holdings(pid("P1"))).to.equal(1n);
    });

    it("4. already purchased ticket cannot be purchased again as original", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(purchasedFixture);

      await expect(tickets.connect(secondBuyer).buyTicket(1, { value: PRICE })).to.be.revertedWith("Ticket already sold");
      await expect(tickets.connect(buyer).buyTicket(1, { value: PRICE })).to.be.revertedWith("Ticket already sold");
      expect((await tickets.getTicket(1)).owner).to.equal(buyer.address);
    });

    it("non-existent ticket cannot be purchased", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(deployFixture);
      await expect(tickets.connect(buyer).buyTicket(1, { value: PRICE })).to.be.revertedWith("Ticket does not exist");
    });
  });

  describe("5-8. Resale price cap", function () {
    it("5. owner can list below the original price", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      await expect(tickets.connect(buyer).listForResale(1, BELOW))
        .to.emit(tickets, "TicketListed")
        .withArgs(1n, buyer.address, BELOW);
      const t = await tickets.getTicket(1);
      expect(t.isListed).to.equal(true);
      expect(t.resalePrice).to.equal(BELOW);
    });

    it("6. owner can list at a 10% markup", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      await tickets.connect(buyer).listForResale(1, MARKUP_10);
      expect((await tickets.getTicket(1)).resalePrice).to.equal(MARKUP_10);
    });

    it("7. owner can list at exactly a 20% markup", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      expect(await tickets.maxResalePrice(1)).to.equal(CAP);
      await tickets.connect(buyer).listForResale(1, CAP);
      expect((await tickets.getTicket(1)).resalePrice).to.equal(CAP);
    });

    it("8. resale price one wei above the cap is rejected", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      // CHANGED message: the cap is now an event policy, not a fixed 120%.
      await expect(tickets.connect(buyer).listForResale(1, OVER_CAP)).to.be.revertedWith("Price above resale cap");
      expect((await tickets.getTicket(1)).isListed).to.equal(false);
    });

    it("unsold ticket cannot be listed, and zero price is rejected", async function () {
      const { tickets, organizer, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      await tickets.createTicket(PRICE);
      await expect(tickets.connect(organizer).listForResale(2, PRICE)).to.be.revertedWith("Ticket not purchased yet");
      await expect(tickets.connect(buyer).listForResale(1, 0)).to.be.revertedWith("Price must be > 0");
    });
  });

  describe("9. Access control on listings", function () {
    it("9a. non-owner cannot list a ticket", async function () {
      const { tickets, organizer, unauthorized } = await networkHelpers.loadFixture(purchasedFixture);
      await expect(tickets.connect(unauthorized).listForResale(1, PRICE)).to.be.revertedWith("Not ticket owner");
      await expect(tickets.connect(organizer).listForResale(1, PRICE)).to.be.revertedWith("Not ticket owner");
    });

    it("9b. non-owner cannot cancel a listing", async function () {
      const { tickets, unauthorized } = await networkHelpers.loadFixture(listedFixture);
      await expect(tickets.connect(unauthorized).cancelListing(1)).to.be.revertedWith("Not ticket owner");
      expect((await tickets.getTicket(1)).isListed).to.equal(true);
    });

    it("non-owner cannot change the price of someone else's listing", async function () {
      const { tickets, unauthorized } = await networkHelpers.loadFixture(listedFixture);
      await expect(tickets.connect(unauthorized).listForResale(1, BELOW)).to.be.revertedWith("Not ticket owner");
      expect((await tickets.getTicket(1)).resalePrice).to.equal(CAP);
    });
  });

  // CHANGED: buyResaleTicket (first come, first served) no longer exists.
  // A secondary buyer now enters a draw and receives the ticket on settlement.
  describe("10-12. Resale settlement and ownership transfer", function () {
    it("10. secondary buyer's deposit is escrowed, then the ticket settles to them", async function () {
      const { tickets, coord, buyer, secondBuyer } = await networkHelpers.loadFixture(listedFixture);

      const entry = tickets.connect(secondBuyer).enterResaleDraw(1, { value: CAP });
      await expect(entry).to.changeEtherBalances(ethers, [secondBuyer, tickets], [-CAP, CAP]);
      expect(await tickets.totalEscrowed()).to.equal(CAP);

      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await expect(coord.fulfill(1))
        .to.emit(tickets, "TicketResold")
        .withArgs(1n, buyer.address, secondBuyer.address, CAP);
      expect(await tickets.totalEscrowed()).to.equal(0n);
    });

    it("11. ownership transfers to the winner and the listing is cleared", async function () {
      const { tickets, secondBuyer } = await networkHelpers.loadFixture(resoldFixture);
      const t = await tickets.getTicket(1);
      expect(t.owner).to.equal(secondBuyer.address);
      expect(t.isSold).to.equal(true);
      expect(t.isListed).to.equal(false);
      expect(t.resalePrice).to.equal(0n);
      expect(t.allocationId).to.equal(0n);
    });

    it("12. previous owner cannot resell or cancel; the old listing cannot be entered", async function () {
      const { tickets, buyer, thirdBuyer } = await networkHelpers.loadFixture(resoldFixture);
      await expect(tickets.connect(buyer).listForResale(1, PRICE)).to.be.revertedWith("Not ticket owner");
      await expect(tickets.connect(buyer).cancelListing(1)).to.be.revertedWith("Not ticket owner");
      await expect(tickets.connect(thirdBuyer).enterResaleDraw(1, { value: CAP })).to.be.revertedWith("Ticket not listed");
    });

    it("seller cannot enter their own draw", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(listedFixture);
      // CHANGED message (was "Already the owner").
      await expect(tickets.connect(buyer).enterResaleDraw(1, { value: CAP })).to.be.revertedWith("Seller cannot enter");
    });
  });

  describe("13. Incorrect payments", function () {
    it("13a. original purchase rejects underpayment, overpayment and zero", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(deployFixture);
      await tickets.createTicket(PRICE);
      for (const value of [PRICE - 1n, PRICE + 1n, 0n]) {
        await expect(tickets.connect(buyer).buyTicket(1, { value })).to.be.revertedWith("Incorrect payment");
      }
      expect((await tickets.getTicket(1)).isSold).to.equal(false);
    });

    it("13b. draw entry rejects underpayment, overpayment and zero", async function () {
      const { tickets, secondBuyer } = await networkHelpers.loadFixture(listedFixture);
      for (const value of [CAP - 1n, CAP + 1n, 0n]) {
        await expect(tickets.connect(secondBuyer).enterResaleDraw(1, { value })).to.be.revertedWith("Incorrect payment");
      }
      expect(await tickets.totalEscrowed()).to.equal(0n);
    });

    it("13c. the listing price cannot be changed while the draw is open", async function () {
      // CHANGED: previously a seller could re-price a live listing. Entrants now
      // commit funds at a fixed price, so the price is frozen once listed; to
      // re-price, the seller cancels (only possible before any entry) and relists.
      const { tickets, buyer } = await networkHelpers.loadFixture(listedFixture);
      await expect(tickets.connect(buyer).listForResale(1, BELOW)).to.be.revertedWith("Already listed");
      await tickets.connect(buyer).cancelListing(1);
      await tickets.connect(buyer).listForResale(1, BELOW);
      expect((await tickets.getTicket(1)).resalePrice).to.equal(BELOW);
    });

    it("13d. plain ETH transfers to the contract are rejected", async function () {
      const { tickets, unauthorized } = await networkHelpers.loadFixture(deployFixture);
      await expect(unauthorized.sendTransaction({ to: await tickets.getAddress(), value: PRICE })).to.revert(ethers);
    });
  });

  describe("14. Payment credits and withdrawal", function () {
    it("14. seller is credited the resale price and can withdraw it once", async function () {
      const { tickets, organizer, buyer } = await networkHelpers.loadFixture(resoldFixture);

      expect(await tickets.pendingWithdrawals(buyer.address)).to.equal(CAP);
      expect(await tickets.pendingWithdrawals(organizer.address)).to.equal(PRICE);

      const tx = tickets.connect(buyer).withdraw();
      await expect(tx).to.emit(tickets, "Withdrawal").withArgs(buyer.address, CAP);
      await expect(tx).to.changeEtherBalances(ethers, [buyer, tickets], [CAP, -CAP]);
      await expect(tickets.connect(buyer).withdraw()).to.be.revertedWith("Nothing to withdraw");
    });

    it("organizer can withdraw original sale revenue only", async function () {
      const { tickets, organizer } = await networkHelpers.loadFixture(resoldFixture);
      await expect(tickets.connect(organizer).withdraw()).to.changeEtherBalance(ethers, organizer, PRICE);
      expect(await ethers.provider.getBalance(await tickets.getAddress())).to.equal(CAP);
    });

    it("user with no credit cannot withdraw", async function () {
      const { tickets, unauthorized } = await networkHelpers.loadFixture(resoldFixture);
      await expect(tickets.connect(unauthorized).withdraw()).to.be.revertedWith("Nothing to withdraw");
    });
  });

  describe("15. Cancelled listings", function () {
    it("15. cancelled listing cannot be entered", async function () {
      const { tickets, buyer, secondBuyer } = await networkHelpers.loadFixture(listedFixture);
      await expect(tickets.connect(buyer).cancelListing(1)).to.emit(tickets, "ListingCancelled").withArgs(1n, buyer.address);

      const t = await tickets.getTicket(1);
      expect(t.isListed).to.equal(false);
      expect(t.resalePrice).to.equal(0n);
      await expect(tickets.connect(secondBuyer).enterResaleDraw(1, { value: CAP })).to.be.revertedWith("Ticket not listed");
      await expect(tickets.connect(secondBuyer).enterResaleDraw(1, { value: 0 })).to.be.revertedWith("Ticket not listed");
    });

    it("cannot cancel a ticket that is not listed", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      await expect(tickets.connect(buyer).cancelListing(1)).to.be.revertedWith("Ticket not listed");
    });
  });

  describe("16. Subsequent resales", function () {
    it("16. second resale is still capped relative to the ORIGINAL price", async function () {
      const { tickets, coord, buyer, secondBuyer, thirdBuyer } = await networkHelpers.loadFixture(resoldFixture);

      expect(await tickets.maxResalePrice(1)).to.equal(CAP);
      await expect(tickets.connect(secondBuyer).listForResale(1, OVER_CAP)).to.be.revertedWith("Price above resale cap");
      await expect(tickets.connect(secondBuyer).listForResale(1, (CAP * 120n) / 100n)).to.be.revertedWith("Price above resale cap");

      await tickets.connect(secondBuyer).listForResale(1, CAP);
      await tickets.connect(thirdBuyer).enterResaleDraw(1, { value: CAP });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await coord.fulfill(2);
      expect((await tickets.getTicket(1)).owner).to.equal(thirdBuyer.address);
      expect(await tickets.pendingWithdrawals(secondBuyer.address)).to.equal(CAP);
      expect(await tickets.pendingWithdrawals(buyer.address)).to.equal(CAP);
    });
  });

  describe("17. Unauthorized transfers and reentrancy", function () {
    it("17a. contract exposes no transfer/approve or direct resale-purchase function", async function () {
      const { tickets } = await networkHelpers.loadFixture(deployFixture);
      const names: string[] = [];
      tickets.interface.forEachFunction((f) => names.push(f.name.toLowerCase()));
      // CHANGED: buyresaleticket added to the list; it was removed so that the
      // randomized draw cannot be bypassed.
      for (const forbidden of ["transfer", "transferfrom", "safetransferfrom", "approve", "setapprovalforall", "buyresaleticket"]) {
        expect(names).to.not.include(forbidden);
      }
    });

    it("17b. ownership only changes through a settled draw", async function () {
      const { tickets, buyer, unauthorized, secondBuyer } = await networkHelpers.loadFixture(purchasedFixture);
      await expect(tickets.connect(secondBuyer).enterResaleDraw(1, { value: PRICE })).to.be.revertedWith("Ticket not listed");
      await expect(tickets.connect(unauthorized).listForResale(1, 1)).to.be.revertedWith("Not ticket owner");
      expect((await tickets.getTicket(1)).owner).to.equal(buyer.address);
    });

    it("17c. reentrant withdraw() cannot drain more than the credited amount", async function () {
      const { tickets, coord, organizer, secondBuyer, thirdBuyer } = await networkHelpers.loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker", [await tickets.getAddress()]);
      const attackerAddr = await attacker.getAddress();
      await tickets.registerParticipant(attackerAddr, pid("ATTACKER"));

      // Attacker buys #1, lists it, secondBuyer wins it -> attacker credited CAP.
      // thirdBuyer buys #2. The organizer does NOT withdraw, so the contract
      // holds 2 * PRICE of other people's money: enough to pay CAP twice.
      await tickets.createTicket(PRICE);
      await tickets.createTicket(PRICE);
      await attacker.buyTicket(1, { value: PRICE });
      await tickets.connect(thirdBuyer).buyTicket(2, { value: PRICE });
      await attacker.listForResale(1, CAP);
      await tickets.connect(secondBuyer).enterResaleDraw(1, { value: CAP });
      await time.increase(WINDOW);
      await tickets.closeResaleDraw(1);
      await coord.fulfill(1);

      const contractAddr = await tickets.getAddress();
      const othersFunds = 2n * PRICE;
      expect(await ethers.provider.getBalance(contractAddr)).to.equal(othersFunds + CAP);

      await expect(attacker.attackWithdraw()).to.changeEtherBalances(ethers, [attackerAddr, contractAddr], [CAP, -CAP]);
      expect(await attacker.reentryAttempts()).to.equal(1n);
      expect(await attacker.reentrySucceeded()).to.equal(false);
      expect(await tickets.pendingWithdrawals(attackerAddr)).to.equal(0n);
      expect(await ethers.provider.getBalance(contractAddr)).to.equal(othersFunds);
      expect(await tickets.pendingWithdrawals(organizer.address)).to.equal(othersFunds);
    });
  });

  describe("Read functions", function () {
    it("getAllTickets returns every ticket in order", async function () {
      const { tickets, buyer } = await networkHelpers.loadFixture(purchasedFixture);
      await tickets.createTicket(BELOW);
      const all = await tickets.getAllTickets();
      expect(all.length).to.equal(2);
      expect(all[0].owner).to.equal(buyer.address);
      expect(all[1].originalPrice).to.equal(BELOW);
      expect(await tickets.remainingTicketsToCreate()).to.equal(MAX_TICKETS - 2n);
    });

    it("getTicket rejects ID 0 and IDs that do not exist", async function () {
      const { tickets } = await networkHelpers.loadFixture(purchasedFixture);
      await expect(tickets.getTicket(0)).to.be.revertedWith("Ticket does not exist");
      await expect(tickets.getTicket(2)).to.be.revertedWith("Ticket does not exist");
    });
  });
});
