import { Router } from "express";
import { z } from "zod";
import { authed, fail, oid, signedIn, type AuthUser } from "../http.js";
import { syncContract } from "../indexer.js";
import { Contract, Dispute, Review, User } from "../models.js";
import { shareLink, store, upload } from "../storage.js";

export const contracts = Router();

/** Ownership check: only the two parties can read or change a contract. */
async function partyContract(id: string, u: AuthUser) {
  const c = await Contract.findOne({ _id: oid(id), $or: [{ clientId: u._id }, { freelancerId: u._id }] });
  return c ?? fail(404, "Contract not found");
}

contracts.get("/contracts", authed(async (_req, res, u) => {
  const list = await Contract.find(
    { $or: [{ clientId: u._id }, { freelancerId: u._id }] },
    "title status totalWei releasedWei refundedWei clientId freelancerId createdAt",
  ).sort({ createdAt: -1 });
  res.json(list);
}));

contracts.get("/contracts/:id", authed(async (req, res, u) => {
  let c = await partyContract(req.params.id, u);
  let reconciled = true;
  try {
    c = (await syncContract(c.onchainId!)) ?? c;
  } catch {
    reconciled = false; // RPC unreachable: serve the last indexed state and say so
  }
  const people = await User.find({ _id: { $in: [c.clientId, c.freelancerId] } }, "fullName headline");
  const person = (id: unknown, wallet?: string | null) => {
    const p = people.find((x) => x.id === String(id));
    return { id: String(id), fullName: p?.fullName, headline: p?.headline, wallet };
  };
  const reviews = await Review.find({ contractId: c._id });
  const dispute = await Dispute.findOne({ contractId: c._id, status: { $ne: "DRAFT" } }, "status verdict");
  const view = c.toObject();
  res.json({
    ...view,
    milestones: view.milestones.map((m) => ({ ...m, files: m.files.map((f) => ({ _id: f._id, name: f.name, size: f.size, mime: f.mime })) })),
    reconciled,
    client: person(c.clientId, c.clientWallet),
    freelancer: person(c.freelancerId, c.freelancerWallet),
    reviews,
    dispute,
  });
}));

/** Stores deliverables; the status only changes once deliverMilestone() is confirmed on-chain. */
contracts.post("/contracts/:id/milestones/:index/submission", signedIn, upload(50, 1).single("file"), authed(async (req, res, u) => {
  const c = await partyContract(req.params.id, u);
  if (String(c.freelancerId) !== u.id) fail(403, "Only the freelancer can deliver");
  const index = Number(req.params.index);
  const m = c.milestones[index];
  if (!m || c.status !== "IN_PROGRESS") return fail(409, "This milestone cannot be delivered");
  if (index > 0 && c.milestones[index - 1].status !== "APPROVED") fail(409, "The previous milestone is not approved yet");
  if (m.status === "SUBMITTED" || m.status === "APPROVED") fail(409, "Already submitted");
  const { notes } = z.object({ notes: z.string().trim().min(1).max(2000) }).parse(req.body);
  if (!req.file) fail(400, "Attach your deliverable");
  m.notes = notes;
  m.set("files", [await store(req.file!, `deliverables/${c.id}`)]);
  await c.save();
  res.json({ ok: true });
}));

contracts.get("/contracts/:id/files/:fileId", authed(async (req, res, u) => {
  const c = await partyContract(req.params.id, u);
  const file = c.milestones.flatMap((m) => [...m.files]).find((f) => String(f._id) === req.params.fileId);
  if (!file) return fail(404, "File not found");
  res.json({ url: shareLink(file.key!, file.name!), name: file.name, mime: file.mime });
}));

contracts.put("/contracts/:id/milestones/:index/feedback", authed(async (req, res, u) => {
  const c = await partyContract(req.params.id, u);
  if (String(c.clientId) !== u.id) fail(403, "Only the client can request a revision");
  const m = c.milestones[Number(req.params.index)];
  if (m?.status !== "SUBMITTED") return fail(409, "Nothing is waiting for review");
  m.feedback = z.object({ feedback: z.string().trim().min(5).max(2000) }).parse(req.body).feedback;
  await c.save();
  res.json({ ok: true });
}));

/** Saves the dispute draft and evidence; raiseDispute() on-chain activates it. */
contracts.post("/contracts/:id/dispute", signedIn, upload(10, 5).array("files", 5), authed(async (req, res, u) => {
  const c = await partyContract(req.params.id, u);
  if (c.status !== "IN_PROGRESS") fail(409, "Only an active contract can be disputed");
  const body = z
    .object({
      reason: z.enum(["Quality", "Scope", "Payment", "Communication", "Other"]),
      otherDetail: z.string().trim().max(200).default(""),
      description: z.string().trim().min(50).max(3000),
    })
    .refine((b) => b.reason !== "Other" || b.otherDetail.length > 0, { message: "required for Other", path: ["otherDetail"] })
    .parse(req.body);
  const files = [];
  for (const f of (req.files as Express.Multer.File[]) ?? []) files.push(await store(f, `evidence/${c.id}`));
  await Dispute.deleteMany({ contractId: c._id, raisedBy: u._id, status: "DRAFT" });
  await Dispute.create({ ...body, contractId: c._id, raisedBy: u._id,
    statements: [{ userId: u._id, text: body.description, files, at: new Date() }] });
  res.json({ ok: true });
}));

contracts.post("/contracts/:id/review", authed(async (req, res, u) => {
  const c = await partyContract(req.params.id, u);
  if (!["COMPLETED", "RESOLVED"].includes(c.status!)) fail(409, "Reviews open after the contract is completed or resolved");
  if (await Dispute.exists({ contractId: c._id, status: { $in: ["OPEN", "UNDER_REVIEW"] } })) fail(409, "A dispute is still active");
  const body = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(1000) }).parse(req.body);
  if (await Review.exists({ contractId: c._id, authorId: u._id })) fail(409, "You already reviewed this contract");
  const subjectId = String(c.clientId) === u.id ? c.freelancerId : c.clientId;
  res.json(await Review.create({ ...body, contractId: c._id, authorId: u._id, subjectId }));
}));
