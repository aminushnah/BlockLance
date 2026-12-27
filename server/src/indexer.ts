import { getAddress, type Log } from "ethers";
import type { Types } from "mongoose";
import {
  CONTRACT_STATUS, DISPUTE_WINDOW_MS, LEDGER_KINDS, MILESTONE_STATUS, VERDICTS,
  escrow, escrowIface, keeperEscrow, ledgerIface, provider, refToId, scaleMilestones,
} from "./chain.js";
import { env } from "./config.js";
import { Audit, ChainEvent, Contract, Dispute, IndexerState, Job, Ledger, Proposal, User } from "./models.js";
import { notify, push } from "./realtime.js";

export const health = { rpcOk: false, lastSyncedAt: null as Date | null };

// All chain processing runs one at a time so the poller and /tx reports never race.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn);
  queue = next.catch(() => {});
  return next;
}

const userByWallet = (address: string) => User.findOne({ walletAddress: getAddress(address) });

/** Creates the off-chain contract for a new escrow, only if it matches a real job and proposal. */
async function createContract(id: number, chain: any, txHash: string) {
  const jobId = refToId(chain.jobRef);
  const job = jobId && (await Job.findById(jobId));
  const [client, freelancer] = await Promise.all([userByWallet(chain.client), userByWallet(chain.freelancer)]);
  // A job cancelled while the lock was in flight still gets its contract, so the funds stay visible.
  if (!job || !["OPEN", "CANCELLED"].includes(job.status!) || !client || !freelancer || String(job.clientId) !== client.id) return null;
  const proposal = await Proposal.findOne({ jobId: job._id, freelancerId: freelancer._id });
  if (!proposal) return null;
  const [amounts] = await escrow.getMilestones(id);
  const onchain = amounts.map(String);
  const plan = job.milestones.map((m) => m.amountWei!);
  const matches = proposal.quotes.some(
    (q) => scaleMilestones(plan, BigInt(q)).join() === onchain.join(),
  );
  if (!matches) return null;

  const contract = await Contract.create({
    onchainId: id,
    jobId: job._id,
    clientId: client._id,
    freelancerId: freelancer._id,
    clientWallet: client.walletAddress,
    freelancerWallet: freelancer.walletAddress,
    title: job.title,
    deadline: job.deadline,
    totalWei: String(chain.total),
    lockTxHash: txHash,
    milestones: job.milestones.map((m, i) => ({ title: m.title, amountWei: onchain[i] })),
  });
  job.status = "IN_PROGRESS";
  await job.save();
  await Proposal.updateMany({ jobId: job._id, _id: { $ne: proposal._id } }, { status: "REJECTED" });
  proposal.status = "APPROVED";
  await proposal.save();
  return contract;
}

/** Copies the authoritative on-chain state onto the MongoDB contract. Safe to run repeatedly. */
export async function syncContract(id: number, txHash = "") {
  const chain = await escrow.getEscrow(id);
  let contract = await Contract.findOne({ onchainId: id });
  if (!contract) contract = await createContract(id, chain, txHash);
  if (!contract) return null;
  const [, statuses] = await escrow.getMilestones(id);
  contract.milestones.forEach((m, i) => (m.status = MILESTONE_STATUS[Number(statuses[i])]));
  contract.releasedWei = String(chain.released);
  contract.refundedWei = String(chain.refunded);
  contract.status = CONTRACT_STATUS[Number(chain.state)] as typeof contract.status;
  if (["COMPLETED", "RESOLVED"].includes(contract.status!) && !contract.completedAt) contract.completedAt = new Date();
  await contract.save();
  if (contract.status === "COMPLETED" || contract.status === "RESOLVED") {
    await Job.updateOne({ _id: contract.jobId }, { status: contract.status });
  }
  return contract;
}

async function audit(disputeId: Types.ObjectId, action: string, actor: string, log: Log, at: Date) {
  const entry = { disputeId, at, source: "CHAIN" as const, action, actor, txHash: log.transactionHash, logIndex: log.index };
  await Audit.create(entry).catch((e) => {
    if (e.code !== 11000) throw e;
  });
}

async function applyEscrowEvent(log: Log, at: Date) {
  const event = escrowIface.parseLog(log);
  if (!event) return;
  const a = event.args;
  const key = `${log.transactionHash}:${log.index}`;
  const isNew = !(await ChainEvent.exists({ key }));
  const done = async () => {
    if (isNew) await ChainEvent.create({ key });
  };

  if (event.name === "ArbiterAvailability") {
    const user = await userByWallet(a.who);
    if (user) {
      user.arbiterAvailable = (await escrow.arbiterSince(a.who)) > 0n;
      await user.save();
      push([user._id], "sync");
    }
    return done();
  }

  const contract = await syncContract(Number(a.id), log.transactionHash);
  if (!contract) return done();
  const parties = [contract.clientId, contract.freelancerId];
  const link = `/contracts/${contract.id}`;
  const index = a.index !== undefined ? Number(a.index) : 0;
  const milestone = contract.milestones[index];
  const label = `${contract.title} · milestone ${index + 1}`;

  switch (event.name) {
    case "EscrowLocked":
      if (isNew) await notify(parties, "milestones", "Escrow funded", contract.title!, link);
      break;
    case "MilestoneDelivered":
      milestone.submittedAt = at;
      milestone.feedback = undefined;
      await contract.save();
      if (isNew) await notify([contract.clientId], "milestones", "Work submitted", label, link);
      break;
    case "RevisionRequested":
      if (isNew) await notify([contract.freelancerId], "milestones", "Revision requested", label, link);
      break;
    case "MilestoneApproved":
      milestone.approvedAt = at;
      milestone.approveTxHash = log.transactionHash;
      await contract.save();
      if (isNew) {
        await notify([contract.freelancerId], "milestones", "Payment released", label, link);
        if (contract.status === "COMPLETED") {
          await notify(parties, "milestones", "Contract completed. Leave a review", contract.title!, link);
        }
      }
      break;
    case "DisputeRaised": {
      const raiser = await userByWallet(a.by);
      let dispute =
        (await Dispute.findOne({ contractId: contract._id, status: { $ne: "DRAFT" } })) ??
        (await Dispute.findOne({ contractId: contract._id, raisedBy: raiser?._id }));
      dispute ??= new Dispute({ contractId: contract._id, raisedBy: raiser?._id, reason: "Other",
        otherDetail: "Raised directly on-chain", description: "No off-chain statement was filed." });
      if (dispute.status === "DRAFT" || dispute.isNew) {
        dispute.status = "OPEN";
        dispute.raisedAt = at;
        dispute.frozenWei = String(a.frozen);
        await dispute.save();
      }
      await audit(dispute._id, "Dispute raised; escrow frozen", a.by, log, at);
      if (isNew) {
        await notify(parties, "disputes", "Dispute opened", contract.title!, `/disputes/${dispute.id}`);
        const arbiters = await User.find({ arbiterAvailable: true, _id: { $nin: parties } }, "walletAddress");
        for (const u of arbiters) {
          if (await escrow.isEligibleArbiter(a.id, u.walletAddress)) {
            await notify([u._id], "disputes", "A case needs an Acting Arbiter", contract.title!, `/disputes/${dispute.id}`);
          }
        }
      }
      break;
    }
    case "VoteCast": {
      const dispute = await Dispute.findOne({ contractId: contract._id, status: { $ne: "DRAFT" } });
      if (!dispute) break;
      const voter = await userByWallet(a.arbiter);
      const vote = { wallet: a.arbiter, userId: voter?._id, verdict: VERDICTS[Number(a.verdict)], at };
      await Dispute.updateOne({ _id: dispute._id, "votes.wallet": { $ne: a.arbiter } }, { $push: { votes: vote } });
      if (voter) await Dispute.updateOne({ _id: dispute._id }, { $addToSet: { arbiterIds: voter._id } });
      await Dispute.updateOne({ _id: dispute._id, status: "OPEN" }, { status: "UNDER_REVIEW" });
      await audit(dispute._id, "Arbiter vote cast", a.arbiter, log, at);
      if (isNew) await notify(parties, "disputes", "An arbiter voted", contract.title!, `/disputes/${dispute.id}`);
      break;
    }
    case "DisputeResolved": {
      const dispute = await Dispute.findOne({ contractId: contract._id, status: { $ne: "DRAFT" } });
      if (!dispute) break;
      dispute.status = "RESOLVED";
      dispute.awaitingEvidence = false;
      dispute.expired = a.expired;
      dispute.verdict = VERDICTS[Number(a.verdict)];
      dispute.resolvedAt = at;
      await dispute.save();
      await audit(dispute._id, `${a.expired ? "No decision in 30 days" : "Arbiter panel decided"}: ${dispute.verdict}`, "Escrow contract", log, at);
      if (isNew) await notify(parties, "disputes", "Dispute resolved", `${contract.title}: ${dispute.verdict}`, `/disputes/${dispute.id}`);
      break;
    }
  }
  push([...parties, ...(await User.find({ arbiterAvailable: true }, "_id")).map((u) => u._id)], "sync");
  await done();
}

/** Ledger rows are keyed by (txHash, logIndex), so re-ingestion cannot duplicate them. */
async function applyLedgerEvent(log: Log, at: Date) {
  const event = ledgerIface.parseLog(log);
  if (!event) return;
  const { escrowId, kind, from, to, amount } = event.args;
  const contract = await syncContract(Number(escrowId), log.transactionHash);
  if (!contract) return;
  const userIds = [contract.clientId, contract.freelancerId];
  const pending = await Ledger.findOne({ txHash: log.transactionHash, logIndex: -1 });
  await Ledger.updateOne(
    { txHash: log.transactionHash, logIndex: log.index },
    {
      status: "CONFIRMED", kind: LEDGER_KINDS[Number(kind)], amountWei: String(amount), from, to, at,
      contractId: contract._id, project: contract.title,
      userIds: [...userIds, ...(pending?.userIds ?? [])].filter((v, i, all) => all.findIndex((x) => String(x) === String(v)) === i),
    },
    { upsert: true },
  );
}

async function applyLogs(logs: Log[]) {
  const times = new Map<number, Date>();
  const ordered = [...logs].sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
  for (const log of ordered) {
    if (!times.has(log.blockNumber)) {
      const block = await provider.getBlock(log.blockNumber);
      times.set(log.blockNumber, new Date(block!.timestamp * 1000));
    }
    const address = log.address.toLowerCase();
    if (address === env.ESCROW_ADDRESS.toLowerCase()) await applyEscrowEvent(log, times.get(log.blockNumber)!);
    if (address === env.LEDGER_ADDRESS.toLowerCase()) await applyLedgerEvent(log, times.get(log.blockNumber)!);
  }
}

/** Drives a user-reported transaction from PENDING to CONFIRMED or FAILED. */
export const processTx = (hash: string) =>
  serial(async () => {
    const row = await Ledger.findOne({ txHash: hash, logIndex: -1, status: "PENDING" });
    if (!row) return;
    const receipt = await provider.getTransactionReceipt(hash);
    if (!receipt) {
      // Dropped or replaced transactions never get a receipt.
      if (Date.now() - row.at!.getTime() > 3_600_000 && !(await provider.getTransaction(hash))) {
        row.status = "FAILED";
        await row.save();
        push(row.userIds, "tx", { txHash: hash, status: "FAILED" });
      }
      return;
    }
    if ((await receipt.confirmations()) < env.CONFIRMATIONS) return;
    const owner = await User.findById(row.userIds[0]);
    if (receipt.from !== owner?.walletAddress || receipt.to?.toLowerCase() !== env.ESCROW_ADDRESS.toLowerCase()) {
      await row.deleteOne(); // not this user's escrow transaction
      return;
    }
    if (receipt.status === 1) {
      await applyLogs([...receipt.logs]);
      const indexed = await Ledger.exists({ txHash: hash, logIndex: { $gte: 0 } });
      if (indexed) await row.deleteOne();
      else await row.set({ status: "CONFIRMED" }).save();
    } else {
      await row.set({ status: "FAILED" }).save();
    }
    const status = receipt.status === 1 ? "CONFIRMED" : "FAILED";
    push(row.userIds, "tx", { txHash: hash, status });
    push(row.userIds, "sync");
  });

async function tick() {
  const pending = await Ledger.find({ status: "PENDING", logIndex: -1 }, "txHash");
  for (const p of pending) await processTx(p.txHash!);

  await serial(async () => {
    const head = (await provider.getBlockNumber()) - env.CONFIRMATIONS + 1;
    const state = await IndexerState.findOne({ key: env.ESCROW_ADDRESS });
    let from = state ? state.lastBlock! + 1 : env.START_BLOCK;
    while (from <= head) {
      const to = Math.min(from + 999, head);
      const logs = await provider.getLogs({ address: [env.ESCROW_ADDRESS, env.LEDGER_ADDRESS], fromBlock: from, toBlock: to });
      await applyLogs(logs);
      await IndexerState.updateOne({ key: env.ESCROW_ADDRESS }, { lastBlock: to }, { upsert: true });
      from = to + 1;
    }
  });
}

/** Settles disputes whose 30 days are over. Uses chain time, as the contract does. */
async function settleExpired() {
  if (!keeperEscrow) return;
  const now = (await provider.getBlock("latest"))!.timestamp * 1000;
  const due = await Dispute.find({ status: { $in: ["OPEN", "UNDER_REVIEW"] }, raisedAt: { $lt: new Date(now - DISPUTE_WINDOW_MS) } });
  for (const d of due) {
    try {
      const contract = await Contract.findById(d.contractId);
      // Already settled on-chain and only waiting to be indexed
      if (!contract || CONTRACT_STATUS[Number((await escrow.getEscrow(contract.onchainId)).state)] !== "DISPUTED") continue;
      const tx = await keeperEscrow.settleExpired(contract.onchainId);
      await tx.wait(1, 120_000);
    } catch (e) {
      console.error("keeper:", (e as Error).message);
    }
  }
}

export function startIndexer(intervalMs = 5000) {
  const loop = async () => {
    try {
      await tick();
      await settleExpired();
      health.rpcOk = true;
      health.lastSyncedAt = new Date();
    } catch (e) {
      health.rpcOk = false;
      console.error("indexer:", (e as Error).message);
    }
    setTimeout(loop, intervalMs);
  };
  void loop();
}
