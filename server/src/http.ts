import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import { isValidObjectId } from "mongoose";
import { env } from "./config.js";
import { User } from "./models.js";

export class HttpError extends Error {
  constructor(public status: number, message: string, public extra: object = {}) {
    super(message);
  }
}
export const fail = (status: number, message: string, extra?: object): never => {
  throw new HttpError(status, message, extra);
};

export type AuthUser = InstanceType<typeof User>;
type Handler = (req: Request, res: Response, user: AuthUser) => Promise<unknown>;

export const route =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function verifyAccess(token: string) {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as { sub: string; v: number };
}

async function loadUser(req: Request): Promise<AuthUser> {
  let claims;
  try {
    claims = verifyAccess((req.headers.authorization || "").replace(/^Bearer /, ""));
  } catch {
    return fail(401, "Session expired");
  }
  const user = await User.findById(claims.sub);
  if (!user || user.tokenVersion !== claims.v) return fail(401, "Session expired");
  return user;
}

/** Goes before upload(), so files from signed-out callers are never read into memory. */
export const signedIn: RequestHandler = (req, res, next) => {
  loadUser(req).then((user) => {
    res.locals.user = user;
    next();
  }, next);
};

/** Authenticated route: validates the bearer token and loads the user. */
export const authed = (fn: Handler): RequestHandler =>
  route(async (req, res) => {
    await fn(req, res, (res.locals.user as AuthUser | undefined) ?? (await loadUser(req)));
  });

export const oid = (value: unknown) =>
  typeof value === "string" && isValidObjectId(value) ? value : fail(404, "Not found");

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err?.name === "ZodError") {
    return res.status(400).json({ error: err.issues.map((i: any) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  }
  if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "File is larger than the allowed size" });
  if (err?.name === "MulterError") return res.status(400).json({ error: "Too many files" });
  if (err?.code === 11000) return res.status(409).json({ error: "That record already exists" });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
}
