import { isHexString } from "ethers";
import { Router } from "express";
import { z } from "zod";
import { escrow } from "../chain.js";
import { authed, escapeRegex, fail, type AuthUser } from "../http.js";
import { health, processTx } from "../indexer.js";
import { Contract, Dispute, Job, Ledger, Proposal, Review } from "../models.js";

/** Dashboard, badge counts, ledger and transaction reporting. */
export const insights = Router();
const sum = (values: (string | null | undefined)[]) => values.reduce((a, v) => a + BigInt(v || 0), 0n);
const monthKey = (d: Date) => d.toISOString().slice(0, 7);

insights.get("/counts", authed(async (_req, res, u) => {
  const mine = await Contract.find({ $or: [{ clientId: u._id }, { freelancerId: u._id }] }, "status");
  let openDisputes = await Dispute.countDocuments({ contractId: { $in: mine.map((c) => c._id) }, status: { $in: ["OPEN", "UNDER_REVIEW"] } });
  if (u.arbiterAvailable && u.walletAddress) {
    const others = await Dispute.find({ status: { $in: ["OPEN", "UNDER_REVIEW"] }, contractId: { $nin: mine.map((c) => c._id) } });
    for (const d of others) {
      const c = await Contract.findById(d.contractId, "onchainId");
      if (c && (await escrow.isEligibleArbiter(c.onchainId, u.walletAddress).catch(() => false))) openDisputes++;
    }
  }
  res.json({ activeContracts: mine.filter((c) => c.status === "IN_PROGRESS" || c.status === "DISPUTED").length, openDisputes });
}));

insights.get("/dashboard", authed(async (_req, res, u) => {
  const isClient = u.activeRole === "CLIENT";
  const contracts = await Contract.find(isClient ? { clientId: u._id } : { freelancerId: u._id }).sort({ createdAt: -1 });
  const rows = await Ledger.find({ contractId: { $in: contracts.map((c) => c._id) }, status: "CONFIRMED", logIndex: { $gte: 0 } });
  const proposals = isClient
    ? await Proposal.find({ jobId: { $in: (await Job.find({ clientId: u._id }, "_id")).map((j) => j._id) } })
    : await Proposal.find({ freelancerId: u._id });
  const reviews = await Review.find({ subjectId: u._id });
  const milestones = contracts.flatMap((c) => c.milestones.map((m) => ({ m, deadline: c.deadline! })));

  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - (5 - i));
    const key = monthKey(d);
    const inMonth = rows.filter((r) => monthKey(r.at!) === key);
    const done = milestones.filter(({ m }) => m.approvedAt && monthKey(m.approvedAt) === key);
    const rated = reviews.filter((r) => monthKey((r as any).createdAt) === key);
    return {
      month: key,
      escrowedWei: String(sum(inMonth.filter((r) => r.kind === "LOCK").map((r) => r.amountWei))),
      releasedWei: String(sum(inMonth.filter((r) => r.kind === "RELEASE").map((r) => r.amountWei))),
      onTime: done.length ? Math.round((100 * done.filter((x) => x.m.submittedAt! <= x.deadline).length) / done.length) : null,
      rating: rated.length ? rated.reduce((a, r) => a + r.stars!, 0) / rated.length : null,
    };
  });

  const approved = milestones.filter(({ m }) => m.status === "APPROVED");
  const open = contracts.filter((c) => c.status === "IN_PROGRESS" || c.status === "DISPUTED");
  const hired = proposals.filter((p) => p.status === "APPROVED").length;
  res.json({
    totals: {
      activeContracts: open.length,
      lockedWei: String(sum(open.map((c) => c.totalWei)) - sum(open.map((c) => c.releasedWei))),
      releasedWei: String(sum(contracts.map((c) => c.releasedWei))),
      openJobs: isClient ? await Job.countDocuments({ clientId: u._id, status: "OPEN" }) : 0,
      rating: reviews.length ? reviews.reduce((a, r) => a + r.stars!, 0) / reviews.length : null,
      onTime: approved.length ? Math.round((100 * approved.filter((x) => x.m.submittedAt! <= x.deadline).length) / approved.length) : null,
    },
    months,
    milestones: { approved: approved.length, total: milestones.length },
    proposals: {
      total: proposals.length,
      accepted: hired,
      pending: proposals.filter((p) => p.status === "PENDING").length,
      rejected: proposals.filter((p) => p.status === "REJECTED").length,
    },
    contracts: open.slice(0, 10).map((c) => ({ id: c.id, title: c.title, status: c.status, totalWei: c.totalWei,
      releasedWei: c.releasedWei, deadline: c.deadline })),
  });
}));

insights.post("/tx", authed(async (req, res, u) => {
  const body = z.object({
    hash: z.string().refine((h) => isHexString(h, 32), "bad transaction hash"),
    action: z.enum(["lockFunds", "deliverMilestone", "requestRevision", "approveMilestone", "raiseDispute", "castVote", "settleExpired", "setArbiterAvailability", "withdraw"]),
    contractId: z.string().regex(/^[0-9a-f]{24}$/).optional(),
  }).parse(req.body);
  if (!u.walletAddress) fail(409, "Link a wallet first");
  const c = body.contractId
    ? await Contract.findOne({ _id: body.contractId, $or: [{ clientId: u._id }, { freelancerId: u._id }] })
    : null;
  await Ledger.updateOne(
    { txHash: body.hash, logIndex: -1 },
    { $setOnInsert: { status: "PENDING", kind: body.action, from: u.walletAddress, userIds: [u._id], contractId: c?._id, project: c?.title ?? "" } },
    { upsert: !(await Ledger.exists({ txHash: body.hash })) },
  );
  void processTx(body.hash).catch((e) => console.error("tx:", e.message));
  res.status(202).json({ ok: true });
}));

async function ledgerFilter(query: unknown, u: AuthUser) {
  const q = z.object({
    search: z.string().max(100).default(""),
    project: z.string().max(100).default(""),
    status: z.enum(["", "PENDING", "CONFIRMED", "FAILED"]).default(""),
    from: z.string().regex(/^(\d{4}-\d\d-\d\d)?$/).default(""),
    to: z.string().regex(/^(\d{4}-\d\d-\d\d)?$/).default(""),
  }).parse(query);
  const filter: Record<string, any> = { userIds: u._id };
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), "i");
    filter.$or = [{ txHash: rx }, { from: rx }, { to: rx }, { kind: rx }, { project: rx }];
  }
  if (q.project) filter.project = q.project;
  if (q.status) filter.status = q.status;
  if (q.from || q.to) {
    filter.at = {};
    if (q.from) filter.at.$gte = new Date(q.from);
    if (q.to) filter.at.$lte = new Date(`${q.to}T23:59:59.999Z`);
  }
  return filter;
}

insights.get("/ledger", authed(async (req, res, u) => {
  const rows = await Ledger.find(await ledgerFilter(req.query, u)).sort({ at: -1 }).limit(1000).lean();
  const timeline: Record<string, Record<string, number | string>> = {};
  for (const r of [...rows].reverse()) {
    const day = r.at!.toISOString().slice(0, 10);
    timeline[day] ??= { day, CONFIRMED: 0, PENDING: 0, FAILED: 0 };
    (timeline[day][r.status!] as number) += Number(r.amountWei) / 1e18;
  }
  res.json({
    rows,
    timeline: Object.values(timeline),
    projects: (await Ledger.distinct("project", { userIds: u._id })).filter(Boolean),
    stale: !health.rpcOk,
    lastSyncedAt: health.lastSyncedAt,
  });
}));

insights.get("/ledger.csv", authed(async (req, res, u) => {
  const rows = await Ledger.find(await ledgerFilter(req.query, u)).sort({ at: -1 }).limit(10_000).lean();
  // Quote every cell and neutralise spreadsheet formulas.
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    return `"${(/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`;
  };
  const lines = [["date", "status", "type", "project", "amount_wei", "from", "to", "tx_hash"],
    ...rows.map((r) => [r.at!.toISOString(), r.status, r.kind, r.project, r.amountWei, r.from, r.to, r.txHash])];
  res.type("text/csv").attachment("blocklance-ledger.csv").send(lines.map((l) => l.map(cell).join(",")).join("\r\n"));
}));
