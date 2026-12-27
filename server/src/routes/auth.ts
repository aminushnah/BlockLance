import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { env } from "../config.js";
import { fail, HttpError, route, type AuthUser } from "../http.js";
import { sendMail } from "../mailer.js";
import { LoginAttempt, User } from "../models.js";
import { publicUser } from "./account.js";

export const auth = Router();
auth.use(rateLimit({ windowMs: 60_000, limit: 30 }));
// Cookie-authenticated endpoints need a custom header, which cross-site forms cannot send.
auth.use((req, _res, next) => {
  next(req.get("x-requested-with") === "blocklance" ? undefined : new HttpError(403, "Missing CSRF header"));
});

const password = z
  .string()
  .min(12, "at least 12 characters")
  .max(72, "at most 72 characters")
  .regex(/[a-z]/, "a lowercase letter is required")
  .regex(/[A-Z]/, "an uppercase letter is required")
  .regex(/\d/, "a number is required")
  .regex(/[^A-Za-z0-9]/, "a symbol is required")
  .refine((p) => Buffer.byteLength(p) <= 72, "too long");

const cookie = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: env.NODE_ENV === "production",
  path: "/api/auth",
};

async function startSession(res: Response, user: AuthUser) {
  const claims = { sub: user.id, v: user.tokenVersion };
  res.cookie("refresh", jwt.sign(claims, env.JWT_REFRESH_SECRET, { expiresIn: "7d" }), { ...cookie, maxAge: 7 * 864e5 });
  res.json({ accessToken: jwt.sign(claims, env.JWT_ACCESS_SECRET, { expiresIn: "15m" }), user: await publicUser(user) });
}

async function userFromCookie(req: Request) {
  try {
    const claims = jwt.verify(req.cookies.refresh, env.JWT_REFRESH_SECRET) as { sub: string; v: number };
    const user = await User.findById(claims.sub);
    return user?.tokenVersion === claims.v ? user : null;
  } catch {
    return null;
  }
}

auth.post("/register", route(async (req, res) => {
  const body = z
    .object({
      fullName: z.string().trim().min(2).max(80),
      email: z.string().trim().toLowerCase().email(),
      password,
      confirmPassword: z.string(),
      role: z.enum(["CLIENT", "FREELANCER"]),
    })
    .refine((b) => b.password === b.confirmPassword, { message: "passwords do not match", path: ["confirmPassword"] })
    .parse(req.body);
  if (await User.exists({ email: body.email })) fail(409, "An account with this email already exists");
  const user = await User.create({
    fullName: body.fullName,
    email: body.email,
    activeRole: body.role,
    passwordHash: await bcrypt.hash(body.password, 12),
  });
  await startSession(res, user);
}));

const dummyHash = bcrypt.hashSync("not-a-real-password", 12);

auth.post("/login", route(async (req, res) => {
  const body = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().max(200) }).parse(req.body);
  const attempt = await LoginAttempt.findOne({ email: body.email });
  const wait = attempt?.lockedUntil ? Math.ceil((attempt.lockedUntil.getTime() - Date.now()) / 1000) : 0;
  if (wait > 0) fail(423, "Too many failed attempts", { retryAfter: wait });

  const user = await User.findOne({ email: body.email });
  const ok = await bcrypt.compare(body.password, String(user?.passwordHash ?? dummyHash));
  if (!user || !ok) {
    const next = await LoginAttempt.findOneAndUpdate(
      { email: body.email },
      { $inc: { failures: 1 }, updatedAt: new Date() },
      { upsert: true, new: true },
    );
    if (next.failures >= 5) {
      await LoginAttempt.updateOne({ email: body.email }, { failures: 0, lockedUntil: new Date(Date.now() + 60_000) });
      fail(423, "Too many failed attempts", { retryAfter: 60 });
    }
    fail(401, "Incorrect email or password");
  }
  await LoginAttempt.deleteOne({ email: body.email });
  await startSession(res, user!);
}));

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function sendResetLink(email: string) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  // At most one email a minute per account.
  const user = await User.findOneAndUpdate(
    { email, $or: [{ "passwordReset.sentAt": null }, { "passwordReset.sentAt": { $lt: new Date(now - 60_000) } }] },
    { passwordReset: { hash: sha256(token), expires: new Date(now + 30 * 60_000), sentAt: new Date(now) } },
  );
  if (!user) return;
  await sendMail(email, "Reset your Blocklance password",
    `Open this link within 30 minutes to choose a new password:\n\n${env.CLIENT_ORIGIN}/reset-password#${token}\n\nIf you did not ask for this, ignore this email.`);
}

/** Same reply, without waiting for the email, whether or not the account exists. */
auth.post("/forgot", route(async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().email() }).parse(req.body);
  void sendResetLink(email).catch((e) => console.error("mail:", e.message));
  res.status(202).json({ ok: true });
}));

auth.post("/reset", route(async (req, res) => {
  const body = z.object({ token: z.string().min(1).max(200), password }).parse(req.body);
  // One atomic update makes the link single-use; the version bump signs out every device.
  const user = await User.findOneAndUpdate(
    { "passwordReset.hash": sha256(body.token), "passwordReset.expires": { $gt: new Date() } },
    { $set: { passwordHash: await bcrypt.hash(body.password, 12) }, $inc: { tokenVersion: 1 }, $unset: { passwordReset: 1 } },
  );
  if (!user) return fail(400, "This link is invalid or has expired. Request a new one.");
  await LoginAttempt.deleteOne({ email: user.email });
  res.json({ ok: true });
}));

auth.post("/refresh", route(async (req, res) => {
  const user = await userFromCookie(req);
  if (!user) return fail(401, "Not signed in");
  await startSession(res, user);
}));

auth.post("/logout", route(async (req, res) => {
  const user = await userFromCookie(req);
  if (user) await user.updateOne({ $inc: { tokenVersion: 1 } });
  res.clearCookie("refresh", cookie).json({ ok: true });
}));
