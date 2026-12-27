import { createServer } from "node:http";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import mongoose from "mongoose";
import { env } from "./config.js";
import { errorHandler, fail, route } from "./http.js";
import { health, startIndexer } from "./indexer.js";
import { closeRealtime, initRealtime } from "./realtime.js";
import { account } from "./routes/account.js";
import { auth } from "./routes/auth.js";
import { contracts } from "./routes/contracts.js";
import { disputes } from "./routes/disputes.js";
import { insights } from "./routes/insights.js";
import { jobs } from "./routes/jobs.js";
import { ensureBucket, presign, readShareToken } from "./storage.js";

const app = express();
app.set("trust proxy", env.TRUST_PROXY); // rate limits need the visitor's IP, not the proxy's
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));
// Before the rate limiter so monitoring is never throttled. An RPC outage only degrades the app.
app.get("/api/health", (_req, res) => {
  const database = mongoose.connection.readyState === 1;
  res.status(database ? 200 : 503).json({ ok: database, database, blockchain: health.rpcOk, lastSyncedAt: health.lastSyncedAt });
});
app.use(rateLimit({ windowMs: 60_000, limit: 600 }));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

app.get("/api/config", (_req, res) => {
  res.json({ chainId: env.CHAIN_ID, escrowAddress: env.ESCROW_ADDRESS, ledgerAddress: env.LEDGER_ADDRESS, explorer: env.EXPLORER_URL });
});
app.get("/api/files/:token", route(async (req, res) => {
  let file;
  try {
    file = readShareToken(req.params.token);
  } catch {
    return fail(410, "This link has expired");
  }
  res.redirect(await presign(file.key, file.name));
}));
app.use("/api/auth", auth);
app.use("/api", account, jobs, contracts, disputes, insights);
app.use((_req, res) => res.status(404).json({ error: "Not found" }));
app.use(errorHandler);

await mongoose.connect(env.MONGO_URI);
await ensureBucket();
const server = createServer(app);
initRealtime(server);
startIndexer();
server.listen(env.PORT, () => console.log(`API on :${env.PORT}`));

// Deploys send SIGTERM: finish requests in progress, then exit.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), 10_000).unref();
    void closeRealtime().then(() => mongoose.disconnect()).then(() => process.exit(0));
  });
}
