import { formatEther, parseEther } from "ethers";
import { Router } from "express";
import { z } from "zod";
import { jobRef, scaleMilestones } from "../chain.js";
import { authed, escapeRegex, fail, oid, type AuthUser } from "../http.js";
import { Job, Proposal, Review, User } from "../models.js";
import { notify, push } from "../realtime.js";

export const jobs = Router();
const MIN_WEI = parseEther("0.001");
const wei = z.string().regex(/^\d{1,30}$/, "expected a wei amount");

const asRole = (u: AuthUser, role: "CLIENT" | "FREELANCER") => {
  if (u.activeRole !== role) fail(403, `Switch to the ${role.toLowerCase()} workspace in Settings`);
};

async function ownJob(id: string, u: AuthUser) {
  const job = await Job.findOne({ _id: oid(id), clientId: u._id });
  return job ?? fail(404, "Job not found");
}

jobs.post("/jobs", authed(async (req, res, u) => {
  asRole(u, "CLIENT");
  const body = z
    .object({
      title: z.string().trim().min(1).max(100),
      description: z.string().trim().min(1).max(5000),
      category: z.string().trim().min(1).max(60),
      skills: z.array(z.string().trim().min(1).max(30)).max(10),
      deadline: z.coerce.date(),
      budgetWei: wei,
      milestones: z.array(z.object({ title: z.string().trim().min(1).max(100), amountWei: wei })).min(1).max(10),
    })
    .parse(req.body);
  if (body.deadline.getTime() < Date.now() + 86_400_000) fail(400, "Deadline must be at least 24 hours away");
  const budget = BigInt(body.budgetWei);
  if (budget < MIN_WEI) fail(400, "Budget must be at least 0.001 ETH");
  if (body.milestones.some((m) => BigInt(m.amountWei) <= 0n)) fail(400, "Every milestone needs an amount");
  if (body.milestones.reduce((a, m) => a + BigInt(m.amountWei), 0n) !== budget) {
    fail(400, "Milestones must add up to the budget exactly");
  }
  const job = await Job.create({ ...body, clientId: u._id, budgetEth: Number(formatEther(budget)) });
  res.status(201).json(job);
}));

jobs.get("/jobs/mine", authed(async (_req, res, u) => {
  const list = await Job.find({ clientId: u._id }).sort({ createdAt: -1 }).lean();
  const counts = await Proposal.aggregate([
    { $match: { jobId: { $in: list.map((j) => j._id) } } },
    { $group: { _id: "$jobId", n: { $sum: 1 } } },
  ]);
  res.json(list.map((j) => ({ ...j, proposalCount: counts.find((c) => String(c._id) === String(j._id))?.n ?? 0 })));
}));

jobs.get("/jobs/open", authed(async (req, res, u) => {
  const q = z
    .object({
      search: z.string().max(100).default(""),
      category: z.string().max(60).default(""),
      maxBudget: z.coerce.number().positive().optional(),
      skills: z.string().max(400).default(""),
      page: z.coerce.number().int().min(1).default(1),
    })
    .parse(req.query);
  const filter: Record<string, unknown> = { status: "OPEN", clientId: { $ne: u._id }, deadline: { $gt: new Date() } };
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), "i");
    filter.$or = [{ title: rx }, { description: rx }];
  }
  if (q.category) filter.category = q.category;
  if (q.maxBudget) filter.budgetEth = { $lte: q.maxBudget };
  const skills = q.skills.split(",").map((s) => s.trim()).filter(Boolean);
  if (skills.length) filter.skills = { $all: skills.map((s) => new RegExp(`^${escapeRegex(s)}$`, "i")) };

  const size = 8;
  const [items, total] = await Promise.all([
    Job.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * size).limit(size).lean(),
    Job.countDocuments(filter),
  ]);
  const mine = await Proposal.find({ freelancerId: u._id, jobId: { $in: items.map((j) => j._id) } }, "-quotes").lean();
  res.json({
    items: items.map((j) => ({ ...j, myProposal: mine.find((p) => String(p.jobId) === String(j._id)) ?? null })),
    total,
    pages: Math.max(1, Math.ceil(total / size)),
  });
}));

jobs.post("/jobs/:id/cancel", authed(async (req, res, u) => {
  const job = await ownJob(req.params.id, u);
  if (job.status !== "OPEN") fail(409, "Only open jobs can be cancelled");
  job.status = "CANCELLED";
  await job.save();
  await Proposal.updateMany({ jobId: job._id }, { status: "REJECTED" });
  res.json(job);
}));

/** Create or edit: one proposal per freelancer per job. */
jobs.put("/jobs/:id/proposal", authed(async (req, res, u) => {
  asRole(u, "FREELANCER");
  if (!u.walletAddress) fail(409, "Link a wallet before bidding so you can be paid");
  const body = z
    .object({ bidWei: wei, durationDays: z.number().int().min(1).max(365), coverLetter: z.string().trim().min(1).max(2000) })
    .parse(req.body);
  const job = await Job.findById(oid(req.params.id));
  if (!job || job.status !== "OPEN") return fail(409, "This job is no longer open");
  if (String(job.clientId) === u.id) fail(403, "You cannot bid on your own job");
  const bid = BigInt(body.bidWei);
  if (bid < MIN_WEI || bid > BigInt(job.budgetWei!)) fail(400, "Bid must be between 0.001 ETH and the budget");

  const existing = await Proposal.findOne({ jobId: job._id, freelancerId: u._id });
  if (existing?.status === "REJECTED") fail(409, "This proposal was declined");
  const proposal = existing ?? new Proposal({ jobId: job._id, freelancerId: u._id });
  proposal.set(body);
  await proposal.save();
  await notify([job.clientId], "proposals", existing ? "Proposal updated" : "New proposal", job.title!, `/jobs/${job.id}`);
  push([job.clientId], "sync");
  res.json(proposal);
}));

jobs.get("/jobs/:id/proposals", authed(async (req, res, u) => {
  const job = await ownJob(req.params.id, u);
  const list = await Proposal.find({ jobId: job._id }, "-quotes").sort({ createdAt: 1 }).lean();
  const people = await User.find({ _id: { $in: list.map((p) => p.freelancerId) } }, "fullName headline walletAddress");
  const ratings = await Review.aggregate([
    { $match: { subjectId: { $in: people.map((p) => p._id) } } },
    { $group: { _id: "$subjectId", rating: { $avg: "$stars" }, count: { $sum: 1 } } },
  ]);
  res.json(list.map((p) => {
    const f = people.find((x) => x.id === String(p.freelancerId));
    const r = ratings.find((x) => String(x._id) === String(p.freelancerId));
    return { ...p, freelancer: { fullName: f?.fullName, headline: f?.headline, wallet: f?.walletAddress, rating: r?.rating ?? null, reviews: r?.count ?? 0 } };
  }));
}));

jobs.post("/proposals/:id/reject", authed(async (req, res, u) => {
  const proposal = await Proposal.findById(oid(req.params.id));
  if (!proposal) return fail(404, "Proposal not found");
  await ownJob(String(proposal.jobId), u);
  proposal.status = "REJECTED";
  await proposal.save();
  await notify([proposal.freelancerId], "proposals", "Proposal declined", "The client chose not to proceed.", "/jobs");
  res.json({ ok: true });
}));

/** Parameters for lockFunds(). Records the quoted bid so the indexer can match the transaction. */
jobs.post("/proposals/:id/lock-params", authed(async (req, res, u) => {
  asRole(u, "CLIENT");
  const proposal = await Proposal.findById(oid(req.params.id));
  if (!proposal || proposal.status !== "PENDING") return fail(409, "Proposal is not available");
  const job = await ownJob(String(proposal.jobId), u);
  if (job.status !== "OPEN") fail(409, "This job already has a contract");
  if (!u.walletAddress) fail(409, "Link your wallet first");
  const freelancer = await User.findById(proposal.freelancerId);
  if (!freelancer?.walletAddress) return fail(409, "The freelancer has no linked wallet");
  if (!proposal.quotes.includes(proposal.bidWei!)) {
    proposal.quotes.push(proposal.bidWei!);
    await proposal.save();
  }
  res.json({
    jobRef: jobRef(job._id),
    freelancer: freelancer.walletAddress,
    amounts: scaleMilestones(job.milestones.map((m) => m.amountWei!), BigInt(proposal.bidWei!)),
    totalWei: proposal.bidWei,
  });
}));
