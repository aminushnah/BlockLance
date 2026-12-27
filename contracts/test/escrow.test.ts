import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

const amounts = [ethers.parseEther("0.3"), ethers.parseEther("0.7")];
const total = amounts[0] + amounts[1];
const ref = ethers.id("job-1");

async function deploy() {
  const [client, freelancer, late, ...others] = await ethers.getSigners();
  const arbiters = others.slice(0, 4);
  const escrow = await ethers.deployContract("EscrowContract", [0]);
  for (const a of arbiters) await escrow.connect(a).setArbiterAvailability(true);
  await time.increase(10);
  await escrow.connect(client).lockFunds(ref, freelancer.address, amounts, { value: total });
  return { escrow, client, freelancer, arbiters, late };
}

describe("lockFunds()", () => {
  it("holds the funds and writes the ledger", async () => {
    const { escrow } = await loadFixture(deploy);
    expect(await ethers.provider.getBalance(escrow)).to.equal(total);
    const ledger = await ethers.getContractAt("PaymentLedger", await escrow.ledger());
    expect(await ledger.entryCount()).to.equal(1);
  });
  it("rejects a wrong sum, self-hire, double funding and outside ledger writes", async () => {
    const { escrow, client, freelancer } = await loadFixture(deploy);
    const e = escrow.connect(client);
    await expect(e.lockFunds(ethers.id("b"), freelancer.address, amounts, { value: 1n }))
      .to.be.revertedWithCustomError(escrow, "BadInput");
    await expect(e.lockFunds(ethers.id("c"), client.address, amounts, { value: total }))
      .to.be.revertedWithCustomError(escrow, "BadInput");
    await expect(e.lockFunds(ref, freelancer.address, amounts, { value: total }))
      .to.be.revertedWithCustomError(escrow, "WrongState");
    const ledger = await ethers.getContractAt("PaymentLedger", await escrow.ledger());
    await expect(ledger.record(1, 0, client.address, client.address, 1, 0))
      .to.be.revertedWithCustomError(ledger, "NotEscrow");
  });
});

describe("approveMilestone()", () => {
  it("is sequential, client-only, and completes the contract", async () => {
    const { escrow, client, freelancer } = await loadFixture(deploy);
    await expect(escrow.connect(freelancer).deliverMilestone(1, 1)).to.be.revertedWithCustomError(escrow, "WrongState");
    await expect(escrow.connect(client).approveMilestone(1, 0)).to.be.revertedWithCustomError(escrow, "WrongState");
    await escrow.connect(freelancer).deliverMilestone(1, 0);
    await escrow.connect(client).requestRevision(1, 0);
    await escrow.connect(freelancer).deliverMilestone(1, 0);
    await expect(escrow.connect(freelancer).approveMilestone(1, 0)).to.be.revertedWithCustomError(escrow, "NotAllowed");
    await expect(escrow.connect(client).approveMilestone(1, 0)).to.changeEtherBalance(freelancer, amounts[0]);
    await escrow.connect(freelancer).deliverMilestone(1, 1);
    await escrow.connect(client).approveMilestone(1, 1);
    expect((await escrow.getEscrow(1)).state).to.equal(2);
    expect(await ethers.provider.getBalance(escrow)).to.equal(0);
  });
});

describe("raiseDispute() and castVote()", () => {
  it("freezes the escrow", async () => {
    const { escrow, client, freelancer, late } = await loadFixture(deploy);
    await expect(escrow.connect(late).raiseDispute(1)).to.be.revertedWithCustomError(escrow, "NotAllowed");
    await escrow.connect(freelancer).deliverMilestone(1, 0);
    await escrow.connect(client).raiseDispute(1);
    await expect(escrow.connect(client).approveMilestone(1, 0)).to.be.revertedWithCustomError(escrow, "WrongState");
  });
  it("blocks parties and late opt-ins from adjudicating", async () => {
    const { escrow, client, freelancer, late } = await loadFixture(deploy);
    await escrow.connect(client).setArbiterAvailability(true);
    await escrow.connect(client).raiseDispute(1);
    await escrow.connect(late).setArbiterAvailability(true);
    for (const who of [client, freelancer, late]) {
      await expect(escrow.connect(who).castVote(1, 0)).to.be.revertedWithCustomError(escrow, "NotAllowed");
    }
  });
  for (const [name, verdict, toF] of [["release", 0, total], ["refund", 1, 0n], ["split", 2, total / 2n]] as const) {
    it(`pays out a ${name} verdict on the second matching vote, exactly once`, async () => {
      const { escrow, client, freelancer, arbiters } = await loadFixture(deploy);
      await escrow.connect(client).raiseDispute(1);
      await expect(escrow.connect(arbiters[0]).castVote(1, verdict)).to.changeEtherBalance(escrow, 0n);
      await expect(escrow.connect(arbiters[1]).castVote(1, verdict))
        .to.changeEtherBalances([freelancer, client], [toF, total - toF]);
      await expect(escrow.connect(arbiters[2]).castVote(1, verdict)).to.be.revertedWithCustomError(escrow, "WrongState");
    });
  }
  it("gives each arbiter one vote", async () => {
    const { escrow, client, arbiters } = await loadFixture(deploy);
    await escrow.connect(client).raiseDispute(1);
    await escrow.connect(arbiters[0]).castVote(1, 0);
    await expect(escrow.connect(arbiters[0]).castVote(1, 0)).to.be.revertedWithCustomError(escrow, "NotAllowed");
    expect((await escrow.getEscrow(1)).state).to.equal(1);
  });
  it("lets the third vote break a tie", async () => {
    const { escrow, client, freelancer, arbiters } = await loadFixture(deploy);
    await escrow.connect(client).raiseDispute(1);
    await escrow.connect(arbiters[0]).castVote(1, 0);
    await escrow.connect(arbiters[1]).castVote(1, 1);
    await expect(escrow.connect(arbiters[2]).castVote(1, 1)).to.changeEtherBalances([freelancer, client], [0n, total]);
  });
  it("splits when three arbiters all disagree", async () => {
    const { escrow, client, freelancer, arbiters } = await loadFixture(deploy);
    await escrow.connect(client).raiseDispute(1);
    await escrow.connect(arbiters[0]).castVote(1, 0);
    await escrow.connect(arbiters[1]).castVote(1, 1);
    await expect(escrow.connect(arbiters[2]).castVote(1, 2)).to.changeEtherBalances([freelancer, client], [total / 2n, total / 2n]);
  });
});

describe("settleExpired()", () => {
  const WINDOW = 30 * 24 * 3600;
  it("splits what is left once, after 30 days, for any caller", async () => {
    const { escrow, client, freelancer, arbiters, late } = await loadFixture(deploy);
    await expect(escrow.connect(late).settleExpired(1)).to.be.revertedWithCustomError(escrow, "WrongState");
    await escrow.connect(freelancer).deliverMilestone(1, 0);
    await escrow.connect(client).approveMilestone(1, 0);
    await escrow.connect(client).raiseDispute(1);
    await escrow.connect(arbiters[0]).castVote(1, 0); // a lone vote does not decide it
    const raised = Number((await escrow.getEscrow(1)).disputedAt);
    await time.setNextBlockTimestamp(raised + WINDOW);
    await expect(escrow.connect(late).settleExpired(1)).to.be.revertedWithCustomError(escrow, "WrongState");
    await time.setNextBlockTimestamp(raised + WINDOW + 1);
    await expect(escrow.connect(late).settleExpired(1))
      .to.changeEtherBalances([freelancer, client], [amounts[1] / 2n, amounts[1] / 2n]);
    await expect(escrow.connect(late).settleExpired(1)).to.be.revertedWithCustomError(escrow, "WrongState");
  });
  it("closes voting at the same moment", async () => {
    const { escrow, client, arbiters } = await loadFixture(deploy);
    await escrow.connect(client).raiseDispute(1);
    const raised = Number((await escrow.getEscrow(1)).disputedAt);
    await time.setNextBlockTimestamp(raised + WINDOW);
    await escrow.connect(arbiters[0]).castVote(1, 0);
    await time.setNextBlockTimestamp(raised + WINDOW + 1);
    await expect(escrow.connect(arbiters[1]).castVote(1, 0)).to.be.revertedWithCustomError(escrow, "NotAllowed");
  });
});
