import { Router } from "express";
import { z } from "zod";
import { DISPUTE_WINDOW_MS, escrow } from "../chain.js";
import { authed, fail, oid, signedIn, type AuthUser } from "../http.js";
import { Audit, Contract, Dispute, User } from "../models.js";
import { notify, push } from "../realtime.js";
import { shareLink, store, upload } from "../storage.js";

export const disputes = Router();

const deadline = (raisedAt?: Date | null) => new Date(raisedAt!.getTime() + DISPUTE_WINDOW_MS);
const includes = (ids: unknown[], u: AuthUser) => ids.some((id) => String(id) === u.id);

/** Parties can see their own case; eligible arbiters (checked on-chain) can see and act; past voters can still see. */
async function access(id: string, u: AuthUser) {
  const dispute = await Dispute.findOne({ _id: oid(id), status: { $ne: "DRAFT" } });
  const contract = dispute && (await Contract.findById(dispute.contractId));
  if (!dispute || !contract) return fail(404, "Dispute not found");
  const isParty = [String(contract.clientId), String(contract.freelancerId)].includes(u.id);
  const canVote: boolean =
    !isParty && dispute.status !== "RESOLVED" && !!u.walletAddress && u.arbiterAvailable &&
    (await escrow.isEligibleArbiter(contract.onchainId, u.walletAddress));
  const isArbiter = !isParty && (canVote || includes(dispute.arbiterIds, u));
  if (!isParty && !isArbiter) fail(404, "Dispute not found");
  return { dispute, contract, isParty, isArbiter, canVote };
}

disputes.get("/disputes", authed(async (_req, res, u) => {
  const all = await Dispute.find({ status: { $ne: "DRAFT" } }).lean();
  const cases = await Contract.find({ _id: { $in: all.map((d) => d.contractId) } });
  const rows = [];
  for (const d of all) {
    const c = cases.find((x) => x.id === String(d.contractId))!;
    const isParty = [String(c.clientId), String(c.freelancerId)].includes(u.id);
    const involved = !isParty && includes(d.arbiterIds ?? [], u);
    const eligible =
      !isParty && d.status !== "RESOLVED" && u.arbiterAvailable && !!u.walletAddress &&
      (await escrow.isEligibleArbiter(c.onchainId, u.walletAddress));
    if (isParty || eligible || involved) {
      rows.push({ ...d, statements: undefined, arbiterIds: undefined, votes: d.votes?.length ?? 0, title: c.title, onchainId: c.onchainId,
        view: eligible || involved ? "ARBITER" : "PARTY" });
    }
  }
  // Priority: open cases first, then the most frozen ETH, then the longest waiting.
  rows.sort((a, b) =>
    Number(a.status === "RESOLVED") - Number(b.status === "RESOLVED") ||
    (BigInt(b.frozenWei || 0) > BigInt(a.frozenWei || 0) ? 1 : BigInt(b.frozenWei || 0) < BigInt(a.frozenWei || 0) ? -1 : 0) ||
    +a.raisedAt! - +b.raisedAt!);

  const distribution: Record<string, bigint> = { RELEASE: 0n, REFUND: 0n, SPLIT: 0n, ACTIVE: 0n };
  for (const r of rows) distribution[r.verdict ?? "ACTIVE"] += BigInt(r.frozenWei || 0);
  res.json({ items: rows, distribution: Object.fromEntries(Object.entries(distribution).map(([k, v]) => [k, String(v)])) });
}));

disputes.get("/disputes/:id", authed(async (req, res, u) => {
  const { dispute, contract, canVote, isParty } = await access(req.params.id, u);
  const people = await User.find({ _id: { $in: [contract.clientId, contract.freelancerId, ...dispute.votes.map((v) => v.userId)] } }, "fullName activeRole");
  const name = (id: unknown) => people.find((p) => p.id === String(id))?.fullName;
  const view = dispute.toObject();
  const resolved = dispute.status === "RESOLVED";
  res.json({
    ...view,
    arbiterIds: undefined,
    deadline: deadline(dispute.raisedAt),
    canSettle: !resolved && Date.now() > deadline(dispute.raisedAt).getTime(),
    votesCast: view.votes.length,
    // The app shows only your own vote until the case is decided, so early votes do not sway later ones.
    votes: view.votes.filter((v) => resolved || String(v.userId) === u.id)
      .map((v) => ({ wallet: v.wallet, name: name(v.userId), verdict: v.verdict, at: v.at })),
    statements: view.statements.map((s) => ({
      at: s.at, text: s.text, side: String(s.userId) === String(contract.clientId) ? "CLIENT" : "FREELANCER",
      files: s.files.map((f) => ({ _id: f._id, name: f.name, size: f.size, mime: f.mime })),
    })),
    contract: { id: contract.id, onchainId: contract.onchainId, title: contract.title,
      clientName: name(contract.clientId), freelancerName: name(contract.freelancerId),
      milestones: contract.milestones.map((m) => ({ title: m.title, amountWei: m.amountWei, status: m.status, notes: m.notes })) },
    canVote,
    isParty,
    audit: await Audit.find({ disputeId: dispute._id }).sort({ at: 1 }),
  });
}));

disputes.get("/disputes/:id/files/:fileId", authed(async (req, res, u) => {
  const { dispute } = await access(req.params.id, u);
  const file = dispute.statements.flatMap((s) => [...s.files]).find((f) => String(f._id) === req.params.fileId);
  if (!file) return fail(404, "File not found");
  res.json({ url: shareLink(file.key!, file.name!), name: file.name, mime: file.mime });
}));

disputes.post("/disputes/:id/statement", signedIn, upload(10, 5).array("files", 5), authed(async (req, res, u) => {
  const { dispute, contract, isParty } = await access(req.params.id, u);
  if (!isParty || dispute.status === "RESOLVED") fail(403, "Only a party to an open dispute can add a statement");
  const { text } = z.object({ text: z.string().trim().min(10).max(3000) }).parse(req.body);
  const incoming = (req.files as Express.Multer.File[]) ?? [];
  const already = dispute.statements.filter((s) => String(s.userId) === u.id).reduce((n, s) => n + s.files.length, 0);
  if (already + incoming.length > 5) fail(400, "Each party can upload up to 5 evidence files");
  const files = [];
  for (const f of incoming) files.push(await store(f, `evidence/${contract.id}`));
  dispute.statements.push({ userId: u._id, text, files, at: new Date() });
  dispute.awaitingEvidence = false;
  await dispute.save();
  await Audit.create({ disputeId: dispute._id, source: "API", action: "Statement and evidence added", actor: u.fullName });
  if (dispute.arbiterIds.length) await notify(dispute.arbiterIds, "disputes", "New evidence filed", contract.title!, `/disputes/${dispute.id}`);
  push([contract.clientId, contract.freelancerId, ...dispute.arbiterIds], "sync");
  res.json({ ok: true });
}));

disputes.post("/disputes/:id/clarification", authed(async (req, res, u) => {
  const { dispute, contract, isArbiter } = await access(req.params.id, u);
  if (!isArbiter || dispute.status === "RESOLVED") fail(403, "Only an Acting Arbiter can request clarification");
  const { question } = z.object({ question: z.string().trim().min(10).max(1000) }).parse(req.body);
  dispute.set({ clarification: question, awaitingEvidence: true, status: "UNDER_REVIEW" });
  if (!includes(dispute.arbiterIds, u)) dispute.arbiterIds.push(u._id);
  await dispute.save();
  await Audit.create({ disputeId: dispute._id, source: "API", action: `Clarification requested: ${question}`, actor: u.fullName });
  await notify([contract.clientId, contract.freelancerId], "disputes", "Arbiter requested clarification", question, `/disputes/${dispute.id}`);
  push([contract.clientId, contract.freelancerId, u._id], "sync");
  res.json({ ok: true });
}));
