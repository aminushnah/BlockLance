import "dotenv/config";
import { z } from "zod";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected a contract address");

export const env = z
  .object({
    PORT: z.coerce.number().default(4000),
    NODE_ENV: z.string().default("development"),
    MONGO_URI: z.string(),
    CLIENT_ORIGIN: z.string().url(),
    PUBLIC_API_URL: z.string().url(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    FILE_LINK_SECRET: z.string().min(32),
    RPC_URL: z.string().url(),
    CHAIN_ID: z.coerce.number().default(11155111),
    CONFIRMATIONS: z.coerce.number().min(1).default(2),
    EXPLORER_URL: z.string().default("https://sepolia.etherscan.io"),
    ESCROW_ADDRESS: address,
    LEDGER_ADDRESS: address,
    START_BLOCK: z.coerce.number().default(0),
    KEEPER_PRIVATE_KEY: z.string().regex(/^(0x[0-9a-fA-F]{64})?$/, "expected a private key").default(""),
    S3_ENDPOINT: z.preprocess((v) => v || undefined, z.string().url().optional()), // empty: AWS S3
    S3_REGION: z.string().default("auto"),
    S3_BUCKET: z.string(),
    S3_ACCESS_KEY: z.string(),
    S3_SECRET_KEY: z.string(),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0), // reverse proxies in front of the API
    SMTP_URL: z.string().default(""), // empty: emails are printed to the console (development only)
    MAIL_FROM: z.string().default("Blocklance <no-reply@localhost>"),
  })
  .superRefine((e, ctx) => {
    const need = (ok: boolean, key: string, message: string) => {
      if (!ok) ctx.addIssue({ code: "custom", path: [key], message });
    };
    need(new Set([e.JWT_ACCESS_SECRET, e.JWT_REFRESH_SECRET, e.FILE_LINK_SECRET]).size === 3, "JWT_ACCESS_SECRET", "the three secrets must differ");
    if (e.NODE_ENV !== "production") return;
    need(e.CLIENT_ORIGIN.startsWith("https://"), "CLIENT_ORIGIN", "must be https in production");
    need(e.PUBLIC_API_URL.startsWith("https://"), "PUBLIC_API_URL", "must be https in production");
    need(!!e.SMTP_URL, "SMTP_URL", "required in production for password resets");
    need(e.S3_SECRET_KEY !== "blocklance-local-secret", "S3_SECRET_KEY", "replace the example storage password");
    need(e.CHAIN_ID !== 31337, "CHAIN_ID", "the local Hardhat chain cannot be used in production");
  })
  .parse(process.env);
