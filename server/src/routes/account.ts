import { randomBytes } from "node:crypto";
import { getAddress, verifyMessage } from "ethers";
import { Router } from "express";
import { z } from "zod";
import { escrow } from "../chain.js";
import { env } from "../config.js";
import { authed, fail, oid, signedIn, type AuthUser } from "../http.js";
import { Contract, Job, Ledger, Notification, Proposal, Review, User } from "../models.js";
import { presign, store, upload } from "../storage.js";

export const account = Router();

export async function publicUser(u: AuthUser) {
  return {
    id: u.id, fullName: u.fullName, email: u.email, activeRole: u.activeRole, walletAddress: u.walletAddress ?? null,
    walletVerifiedAt: u.walletVerifiedAt, headline: u.headline, location: u.location, timezone: u.timezone,
    theme: u.theme, arbiterAvailable: u.arbiterAvailable, prefs: u.prefs,
    avatarUrl: u.avatarKey ? await presign(u.avatarKey, undefined, 3600) : null,
  };
}

account.get("/me", authed(async (_req, res, u) => res.json(await publicUser(u))));

account.patch("/me", authed(async (req, res, u) => {
  const pref = z.boolean().optional();
  const body = z
    .object({
      fullName: z.string().trim().min(2).max(80),
      headline: z.string().max(120),
      location: z.string().max(80),
      timezone: z.string().max(60),
      theme: z.enum(["light", "dark"]),
      activeRole: z.enum(["CLIENT", "FREELANCER"]),
      prefs: z.object({ txAlerts: pref, milestones: pref, disputes: pref, proposals: pref, ledgerAutoSync: pref, reverifyOnChange: pref }),
    })
    .partial()
    .strict()
    .parse(req.body);
  const { prefs, ...rest } = body;
  u.set(rest);
  for (const [k, v] of Object.entries(prefs ?? {})) u.set(`prefs.${k}`, v);
  await u.save();
  res.json(await publicUser(u));
}));

account.post("/me/avatar", signedIn, upload(5, 1).single("file"), authed(async (req, res, u) => {
  if (!req.file) fail(400, "Choose an image");
  u.avatarKey = (await store(req.file!, `avatars/${u.id}`, ["png", "jpg", "jpeg"])).key;
  await u.save();
  res.json(await publicUser(u));
}));

// EIP-4361 (Sign-In with Ethereum) wallet binding
account.post("/wallet/nonce", authed(async (req, res, u) => {
  const address = getAddress(z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }).parse(req.body).address);
  const now = new Date();
  const message = [
    `${new URL(env.CLIENT_ORIGIN).host} wants you to sign in with your Ethereum account:`,
    address,
    "",
    "Link this wallet to your Blocklance account.",
    "",
    `URI: ${env.CLIENT_ORIGIN}`,
    "Version: 1",
    `Chain ID: ${env.CHAIN_ID}`,
    `Nonce: ${randomBytes(12).toString("hex")}`,
    `Issued At: ${now.toISOString()}`,
  ].join("\n");
  u.walletNonce = { message, expires: new Date(now.getTime() + 5 * 60_000) };
  await u.save();
  res.json({ message });
}));

account.post("/wallet/verify", authed(async (req, res, u) => {
  const { signature } = z.object({ signature: z.string() }).parse(req.body);
  const nonce = u.walletNonce;
  if (!nonce?.message || nonce.expires! < new Date()) fail(400, "Signature request expired. Try again.");
  const signer = verifyMessage(nonce!.message!, signature);
  if (signer !== nonce!.message!.split("\n")[1]) fail(400, "Signature does not match the wallet");
  if (await User.exists({ walletAddress: signer, _id: { $ne: u._id } })) {
    fail(409, "This wallet is already linked to another account");
  }
  if (u.walletAddress && u.walletAddress !== signer) {
    const open = await Contract.exists({ $or: [{ clientId: u._id }, { freelancerId: u._id }], status: { $in: ["IN_PROGRESS", "DISPUTED"] } });
    if (open) fail(409, "Finish your active contracts before changing wallets: payouts go to the original address");
  }
  u.walletAddress = signer;
  u.arbiterAvailable = (await escrow.arbiterSince(signer)) > 0n; // may have opted in before linking
  u.walletVerifiedAt = new Date();
  u.walletNonce = undefined;
  await u.save();
  res.json(await publicUser(u));
}));

account.get("/notifications", authed(async (_req, res, u) => {
  const [items, unread] = await Promise.all([
    Notification.find({ userId: u._id }).sort({ createdAt: -1 }).limit(50),
    Notification.countDocuments({ userId: u._id, read: false }),
  ]);
  res.json({ items, unread });
}));

account.post("/notifications/read-all", authed(async (_req, res, u) => {
  await Notification.updateMany({ userId: u._id }, { read: true });
  res.json({ ok: true });
}));

account.post("/notifications/:id/read", authed(async (req, res, u) => {
  await Notification.updateOne({ _id: oid(req.params.id), userId: u._id }, { read: true });
  res.json({ ok: true });
}));

account.get("/me/export", authed(async (_req, res, u) => {
  const mine = { $or: [{ clientId: u._id }, { freelancerId: u._id }] };
  res.attachment("blocklance-account.json").json({
    exportedAt: new Date(),
    profile: { ...(await publicUser(u)), avatarUrl: undefined },
    jobs: await Job.find({ clientId: u._id }),
    proposals: await Proposal.find({ freelancerId: u._id }, "-quotes"),
    contracts: await Contract.find(mine, "-milestones.files.key"),
    ledger: await Ledger.find({ userIds: u._id }),
    reviews: await Review.find({ $or: [{ authorId: u._id }, { subjectId: u._id }] }),
  });
}));
