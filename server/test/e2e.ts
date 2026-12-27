/**
 * Runs the whole product against real services: API, local chain, MongoDB and S3 storage.
 * Needs `docker compose up -d`. Uses its own ports, database and bucket, so a running dev setup is untouched.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Contract, ContractFactory, HDNodeWallet, JsonRpcProvider, parseEther, type JsonRpcSigner } from "ethers";
import mongoose from "mongoose";

const root = fileURLToPath(new URL("../../", import.meta.url));
const RPC = "http://127.0.0.1:18545";
const API = "http://127.0.0.1:14000";
const db = `blocklance_e2e_${randomBytes(4).toString("hex")}`;
const MONGO_URI = `${process.env.E2E_MONGO || "mongodb://127.0.0.1:27018"}/${db}`;
const PASSWORD = "Correct-horse-9";
const children: ChildProcess[] = [];
let log = "";

function start(args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (d) => (log += d));
  child.stderr!.on("data", (d) => (log += d));
  children.push(child);
}
async function until<T>(what: string, fn: () => Promise<T>, ms = 30_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out: ${what}\n${log.slice(-3000)}`);
}

class Person {
  token = "";
  email: string;
  constructor(public name: string, public role: string, public signer: JsonRpcSigner, public escrow: Contract) {
    this.email = `${name.toLowerCase()}@example.com`;
  }
  async call(path: string, method = "GET", body?: unknown, expected = [200, 201, 202]) {
    const form = body instanceof FormData;
    const res = await fetch(`${API}/api${path}`, {
      method,
      headers: { "x-requested-with": "blocklance", authorization: `Bearer ${this.token}`, ...(body && !form ? { "content-type": "application/json" } : {}) },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    const data: any = await res.json();
    assert.ok(expected.includes(res.status), `${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    return data;
  }
  async join() {
    this.token = (await this.call("/auth/register", "POST", {
      fullName: `${this.name} Test`, email: this.email, password: PASSWORD, confirmPassword: PASSWORD, role: this.role,
    })).accessToken;
    const { message } = await this.call("/wallet/nonce", "POST", { address: this.signer.address });
    await this.call("/wallet/verify", "POST", { signature: await this.signer.signMessage(message) });
  }
  async tx(action: string, args: unknown[], value = 0n, contractId?: string) {
    const tx = await this.escrow.getFunction(action)(...args, { value });
    await tx.wait();
    await this.call("/tx", "POST", { hash: tx.hash, action, contractId });
  }
}

let client: Person, freelancer: Person, arbiter: Person, arbiter2: Person;
const milestones = [parseEther("0.3"), parseEther("0.7")];
const provider = new JsonRpcProvider(RPC, 31337, { staticNetwork: true, cacheTimeout: -1 });
const pdf = () => new Blob(["%PDF-1.4 test"], { type: "application/pdf" });

async function dispute(title: string) {
  const c = await hire(title);
  const draft = new FormData();
  draft.set("reason", "Quality");
  draft.set("description", "The work delivered does not match what we agreed in the job post.");
  await client.call(`/contracts/${c._id}/dispute`, "POST", draft);
  await client.tx("raiseDispute", [c.onchainId], 0n, c._id);
  const d = await until("arbiter sees the case", async () => (await arbiter.call("/disputes")).items.find((x: any) => x.title === title));
  return { c, d };
}
const resolved = (id: string) => until("dispute resolves", async () => {
  const x = await client.call(`/disputes/${id}`);
  return x.status === "RESOLVED" && x;
});

async function hire(title: string) {
  const job = await client.call("/jobs", "POST", {
    title, description: "Build it", category: "Web", skills: ["TypeScript"], deadline: new Date(Date.now() + 7 * 864e5),
    budgetWei: String(parseEther("1")), milestones: milestones.map((a, i) => ({ title: `Part ${i + 1}`, amountWei: String(a) })),
  });
  const bid = await freelancer.call(`/jobs/${job._id}/proposal`, "PUT", { bidWei: String(parseEther("1")), durationDays: 5, coverLetter: "Hi" });
  const p = await client.call(`/proposals/${bid._id}/lock-params`, "POST");
  await client.tx("lockFunds", [p.jobRef, p.freelancer, p.amounts], BigInt(p.totalWei));
  const row = await until("contract is indexed", async () => (await client.call("/contracts")).find((c: any) => c.title === title));
  return client.call(`/contracts/${row._id}`);
}

before(async () => {
  start([`${root}node_modules/hardhat/internal/cli/bootstrap.js`, "node", "--port", "18545"], `${root}contracts`);
  await until("local chain", () => provider.send("eth_chainId", []));
  const { abi, bytecode } = JSON.parse(readFileSync(`${root}contracts/artifacts/contracts/EscrowContract.sol/EscrowContract.json`, "utf8"));
  const signers = await Promise.all([0, 1, 2, 3, 4].map((i) => provider.getSigner(i)));
  const escrow = (await new ContractFactory(abi, bytecode, signers[0]).deploy(0)) as Contract;
  await escrow.waitForDeployment();
  const address = await escrow.getAddress();
  start(["--import", "tsx", "src/index.ts"], `${root}server`, {
    NODE_ENV: "test", PORT: "14000", MONGO_URI, CLIENT_ORIGIN: "http://localhost:5173", PUBLIC_API_URL: API,
    JWT_ACCESS_SECRET: randomBytes(32).toString("hex"), JWT_REFRESH_SECRET: randomBytes(32).toString("hex"), FILE_LINK_SECRET: randomBytes(32).toString("hex"),
    RPC_URL: RPC, CHAIN_ID: "31337", CONFIRMATIONS: "1", ESCROW_ADDRESS: address, LEDGER_ADDRESS: await escrow.getFunction("ledger")(), START_BLOCK: "0",
    KEEPER_PRIVATE_KEY: HDNodeWallet.fromPhrase("test test test test test test test test test test test junk", "", "m/44'/60'/0'/0/19").privateKey,
    S3_ENDPOINT: process.env.E2E_S3 || "http://127.0.0.1:9000", S3_REGION: "us-east-1", S3_BUCKET: "blocklance-e2e",
    S3_ACCESS_KEY: "blocklance", S3_SECRET_KEY: "blocklance-local-secret", SMTP_URL: "",
  });
  await until("API and indexer", async () => {
    const h = await (await fetch(`${API}/api/health`)).json();
    return h.ok && h.blockchain;
  });
  const person = (name: string, role: string, i: number) => new Person(name, role, signers[i], new Contract(address, abi, signers[i]));
  client = person("Client", "CLIENT", 1);
  freelancer = person("Freelancer", "FREELANCER", 2);
  arbiter = person("Arbiter", "CLIENT", 3);
  arbiter2 = person("Arbiter2", "FREELANCER", 4);
  await Promise.all([client.join(), freelancer.join(), arbiter.join(), arbiter2.join()]);
});

after(async () => {
  for (const c of children) c.kill();
  provider.destroy();
  await mongoose.connect(MONGO_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test("signed-out callers cannot upload", async () => {
  const body = new FormData();
  body.set("file", pdf(), "a.pdf");
  assert.equal((await fetch(`${API}/api/me/avatar`, { method: "POST", body })).status, 401);
});

test("a job goes from posting to payment and review", async () => {
  const c = await hire("Happy path");
  for (let i = 0; i < 2; i++) {
    const body = new FormData();
    body.set("notes", "Done");
    body.set("file", pdf(), "work.pdf");
    await freelancer.call(`/contracts/${c._id}/milestones/${i}/submission`, "POST", body);
    await freelancer.tx("deliverMilestone", [c.onchainId, i], 0n, c._id);
    const seen = await client.call(`/contracts/${c._id}`);
    assert.equal(seen.milestones[i].status, "SUBMITTED");
    const { url } = await client.call(`/contracts/${c._id}/files/${seen.milestones[i].files[0]._id}`);
    assert.equal(await (await fetch(url)).text(), "%PDF-1.4 test");
    const before = await provider.getBalance(freelancer.signer.address);
    await client.tx("approveMilestone", [c.onchainId, i], 0n, c._id);
    assert.equal((await provider.getBalance(freelancer.signer.address)) - before, milestones[i]);
    assert.equal((await freelancer.call(`/contracts/${c._id}`)).milestones[i].status, "APPROVED");
  }
  assert.equal((await client.call(`/contracts/${c._id}`)).status, "COMPLETED");
  await client.call(`/contracts/${c._id}/review`, "POST", { stars: 5, comment: "Great" });
  await until("ledger shows the lock and both payments", async () =>
    (await freelancer.call("/ledger")).rows.filter((r: any) => r.status === "CONFIRMED" && r.project === "Happy path" && r.logIndex >= 0).length === 3);
  await arbiter.call(`/contracts/${c._id}`, "GET", undefined, [404]); // outsiders cannot read it
});

test("an oversized job reference cannot stop indexing, and two matching votes decide a dispute", async () => {
  const outsider = arbiter.escrow;
  await (await outsider.getFunction("lockFunds")("0x" + "ff".repeat(32), client.signer.address, [parseEther("0.001")], { value: parseEther("0.001") })).wait();
  for (const a of [arbiter, arbiter2]) {
    await a.tx("setArbiterAvailability", [true]);
    await until("arbiter flag", async () => (await a.call("/me")).arbiterAvailable);
  }

  const { c, d } = await dispute("Disputed job");
  assert.equal(d.view, "ARBITER");
  await arbiter2.call(`/disputes/${d._id}/clarification`, "POST", { question: "Which part does not match?" });
  await client.call(`/disputes/${d._id}/clarification`, "POST", { question: "Parties cannot ask this" }, [403]);
  await arbiter.tx("castVote", [c.onchainId, 2]);
  const waiting = await until("first vote is indexed", async () => {
    const x = await client.call(`/disputes/${d._id}`);
    return x.votesCast === 1 && x;
  });
  assert.equal(waiting.status, "UNDER_REVIEW");
  assert.deepEqual(waiting.votes, []); // hidden until decided
  const own = await arbiter.call(`/disputes/${d._id}`);
  assert.deepEqual([own.canVote, own.votes[0].verdict], [false, "SPLIT"]);
  await arbiter2.tx("castVote", [c.onchainId, 2]);
  const done = await resolved(d._id);
  assert.deepEqual([done.verdict, done.expired, done.votes.length], ["SPLIT", false, 2]);
  const after = await client.call(`/contracts/${c._id}`);
  assert.deepEqual([after.releasedWei, after.refundedWei], [String(parseEther("0.5")), String(parseEther("0.5"))]);

  // The background indexer, not only reported transactions, must get past the hostile block.
  const head = await provider.getBlockNumber();
  await mongoose.connect(MONGO_URI);
  await until("indexer reaches the chain head", async () =>
    ((await mongoose.connection.db!.collection("indexerstates").findOne({}))?.lastBlock ?? 0) >= head);
  await mongoose.disconnect();
});

test("an undecided dispute is split automatically after 30 days", async () => {
  const { c, d } = await dispute("Ignored dispute");
  await provider.send("evm_increaseTime", [30 * 86400 + 60]);
  await provider.send("evm_mine", []);
  const done = await resolved(d._id); // nobody votes or presses anything: the server's keeper settles it
  assert.deepEqual([done.verdict, done.expired, done.votes.length], ["SPLIT", true, 0]);
  const after = await client.call(`/contracts/${c._id}`);
  assert.deepEqual([after.status, after.releasedWei, after.refundedWei], ["RESOLVED", String(parseEther("0.5")), String(parseEther("0.5"))]);
});

test("password reset is single-use and signs out old sessions", async () => {
  await client.call("/auth/forgot", "POST", { email: "nobody@example.com" });
  await client.call("/auth/forgot", "POST", { email: client.email });
  const token = await until("reset email", async () => log.match(/reset-password#([\w-]+)/)?.[1]);
  const password = "Another-horse-10";
  await client.call("/auth/reset", "POST", { token, password });
  await client.call("/auth/reset", "POST", { token, password }, [400]);
  await client.call("/me", "GET", undefined, [401]);
  await client.call("/auth/login", "POST", { email: client.email, password: PASSWORD }, [401]);
  client.token = (await client.call("/auth/login", "POST", { email: client.email, password })).accessToken;
  await client.call("/me");
});
