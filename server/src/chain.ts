import { Contract as EthersContract, Interface, JsonRpcProvider, toBeHex, Wallet, zeroPadValue } from "ethers";
import { env } from "./config.js";

export const escrowAbi = [
  "function getEscrow(uint256) view returns (tuple(address client,address freelancer,bytes32 jobRef,uint256 total,uint256 released,uint256 refunded,uint256 approvedCount,uint256 milestoneCount,uint8 state,uint64 disputedAt))",
  "function getMilestones(uint256) view returns (uint256[] amounts, uint8[] statuses)",
  "function arbiterSince(address) view returns (uint64)",
  "function isEligibleArbiter(uint256,address) view returns (bool)",
  "event EscrowLocked(uint256 indexed id, bytes32 indexed jobRef, address indexed client, address freelancer, uint256 total)",
  "event MilestoneDelivered(uint256 indexed id, uint256 index)",
  "event RevisionRequested(uint256 indexed id, uint256 index)",
  "event MilestoneApproved(uint256 indexed id, uint256 index, uint256 amount)",
  "event DisputeRaised(uint256 indexed id, address indexed by, uint256 frozen)",
  "function settleExpired(uint256)",
  "event VoteCast(uint256 indexed id, address indexed arbiter, uint8 verdict)",
  "event DisputeResolved(uint256 indexed id, uint8 verdict, uint256 toFreelancer, uint256 toClient, bool expired)",
  "event ArbiterAvailability(address indexed who, bool available)",
];
export const ledgerAbi = [
  "event Entry(uint256 indexed escrowId, uint8 kind, address indexed from, address indexed to, uint256 amount, uint256 milestone)",
];

export const provider = new JsonRpcProvider(env.RPC_URL, env.CHAIN_ID, { staticNetwork: true, cacheTimeout: -1 });
export const escrow = new EthersContract(env.ESCROW_ADDRESS, escrowAbi, provider);
/** Sends the 30-day settlement. Without a key, someone has to press the button in the app. */
export const keeperEscrow = env.KEEPER_PRIVATE_KEY
  ? new EthersContract(env.ESCROW_ADDRESS, escrowAbi, new Wallet(env.KEEPER_PRIVATE_KEY, provider))
  : null;
export const escrowIface = new Interface(escrowAbi);
export const ledgerIface = new Interface(ledgerAbi);

/** A MongoDB ObjectId as the bytes32 job reference stored on-chain. */
export const jobRef = (id: unknown) => zeroPadValue("0x" + String(id), 32);
/** Null when the reference is not an ObjectId: anyone can call lockFunds() with arbitrary bytes. */
export const refToId = (ref: string) => (BigInt(ref) >> 96n ? null : toBeHex(BigInt(ref), 12).slice(2));

export const MILESTONE_STATUS = ["PENDING", "SUBMITTED", "REVISION_REQUESTED", "APPROVED"];
export const CONTRACT_STATUS = ["IN_PROGRESS", "DISPUTED", "COMPLETED", "RESOLVED"];
export const VERDICTS = ["RELEASE", "REFUND", "SPLIT"] as const;
export const DISPUTE_WINDOW_MS = 30 * 864e5; // DISPUTE_WINDOW in EscrowContract.sol
export const LEDGER_KINDS = ["LOCK", "RELEASE", "REFUND"];

/** Splits a bid across milestones in proportion to the job's plan; the last one takes the remainder. */
export function scaleMilestones(amountsWei: string[], bidWei: bigint) {
  const budget = amountsWei.reduce((a, b) => a + BigInt(b), 0n);
  const scaled = amountsWei.map((a) => (BigInt(a) * bidWei) / budget);
  scaled[scaled.length - 1] += bidWei - scaled.reduce((a, b) => a + b, 0n);
  return scaled.map(String);
}
