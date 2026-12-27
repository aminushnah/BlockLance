import mongoose, { Schema } from "mongoose";

const { ObjectId, Mixed } = Schema.Types;
const opts = { timestamps: true } as const;
const role = { type: String, enum: ["CLIENT", "FREELANCER"] };
const fileSchema = new Schema({ key: String, name: String, size: Number, mime: String }, { _id: true });

export const User = mongoose.model(
  "User",
  new Schema(
    {
      fullName: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true },
      passwordHash: { type: String, required: true },
      activeRole: { ...role, required: true },
      walletAddress: { type: String, unique: true, sparse: true },
      walletNonce: { message: String, expires: Date },
      walletVerifiedAt: Date,
      tokenVersion: { type: Number, default: 0 },
      passwordReset: { hash: String, expires: Date, sentAt: Date }, // only the token's hash is stored
      headline: { type: String, default: "" },
      location: { type: String, default: "" },
      timezone: { type: String, default: "" },
      avatarKey: String,
      theme: { type: String, enum: ["light", "dark"], default: "light" },
      arbiterAvailable: { type: Boolean, default: false }, // mirrors the on-chain flag
      prefs: {
        txAlerts: { type: Boolean, default: true },
        milestones: { type: Boolean, default: true },
        disputes: { type: Boolean, default: true },
        proposals: { type: Boolean, default: true },
        ledgerAutoSync: { type: Boolean, default: true },
        reverifyOnChange: { type: Boolean, default: true },
      },
    },
    opts,
  ),
);

export const LoginAttempt = mongoose.model(
  "LoginAttempt",
  new Schema({
    email: { type: String, unique: true },
    failures: { type: Number, default: 0 },
    lockedUntil: Date,
    updatedAt: { type: Date, default: Date.now, expires: 86400 },
  }),
);

export const Notification = mongoose.model(
  "Notification",
  new Schema(
    { userId: { type: ObjectId, index: true }, type: String, title: String, body: String, link: String,
      read: { type: Boolean, default: false } },
    opts,
  ),
);

export const Job = mongoose.model(
  "Job",
  new Schema(
    {
      clientId: { type: ObjectId, ref: "User", index: true },
      title: String,
      description: String,
      category: String,
      skills: [String],
      deadline: Date,
      budgetWei: String,
      budgetEth: Number, // for range filtering only; money math uses budgetWei
      milestones: [{ _id: false, title: String, amountWei: String }],
      status: { type: String, enum: ["OPEN", "IN_PROGRESS", "COMPLETED", "RESOLVED", "CANCELLED"], default: "OPEN", index: true },
    },
    opts,
  ),
);

const proposalSchema = new Schema(
  {
    jobId: { type: ObjectId, ref: "Job" },
    freelancerId: { type: ObjectId, ref: "User" },
    bidWei: String,
    durationDays: Number,
    coverLetter: String,
    status: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "PENDING" },
    // every bid amount offered to the client for locking, so a later edit cannot orphan an in-flight tx
    quotes: [String],
  },
  opts,
);
proposalSchema.index({ jobId: 1, freelancerId: 1 }, { unique: true });
export const Proposal = mongoose.model("Proposal", proposalSchema);

export const Contract = mongoose.model(
  "Contract",
  new Schema(
    {
      onchainId: { type: Number, unique: true },
      jobId: { type: ObjectId, ref: "Job" },
      clientId: { type: ObjectId, ref: "User", index: true },
      freelancerId: { type: ObjectId, ref: "User", index: true },
      clientWallet: String,
      freelancerWallet: String,
      title: String,
      deadline: Date,
      totalWei: String,
      releasedWei: { type: String, default: "0" },
      refundedWei: { type: String, default: "0" },
      status: { type: String, enum: ["IN_PROGRESS", "DISPUTED", "COMPLETED", "RESOLVED"], default: "IN_PROGRESS" },
      completedAt: Date,
      lockTxHash: String,
      milestones: [
        {
          _id: false,
          title: String,
          amountWei: String,
          status: { type: String, default: "PENDING" },
          notes: String,
          files: [fileSchema],
          feedback: String,
          submittedAt: Date,
          approvedAt: Date,
          approveTxHash: String,
        },
      ],
    },
    opts,
  ),
);

export const Dispute = mongoose.model(
  "Dispute",
  new Schema(
    {
      contractId: { type: ObjectId, ref: "Contract", index: true },
      raisedBy: { type: ObjectId, ref: "User" },
      reason: { type: String, enum: ["Quality", "Scope", "Payment", "Communication", "Other"] },
      otherDetail: String,
      description: String,
      statements: [{ userId: ObjectId, text: String, files: [fileSchema], at: Date }],
      status: { type: String, enum: ["DRAFT", "OPEN", "UNDER_REVIEW", "RESOLVED"], default: "DRAFT" },
      awaitingEvidence: { type: Boolean, default: false },
      clarification: String,
      arbiterIds: [{ type: ObjectId, ref: "User" }], // everyone who voted or asked for clarification
      votes: [{ _id: false, wallet: String, userId: ObjectId, verdict: String, at: Date }],
      expired: { type: Boolean, default: false }, // settled by the 30-day rule
      frozenWei: String,
      verdict: { type: String, enum: ["RELEASE", "REFUND", "SPLIT"] },
      raisedAt: Date,
      resolvedAt: Date,
    },
    opts,
  ),
);

// Append-only audit trail: updates and deletes are refused at the model layer.
const auditSchema = new Schema({
  disputeId: { type: ObjectId, index: true },
  at: { type: Date, default: Date.now },
  source: { type: String, enum: ["CHAIN", "API"] },
  action: String,
  actor: String,
  txHash: String,
  logIndex: Number,
});
auditSchema.index({ txHash: 1, logIndex: 1 }, { unique: true, partialFilterExpression: { source: "CHAIN" } });
auditSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "deleteOne", "deleteMany", "findOneAndDelete"], () => {
  throw new Error("Audit entries are immutable");
});
export const Audit = mongoose.model("Audit", auditSchema);

const reviewSchema = new Schema(
  { contractId: ObjectId, authorId: ObjectId, subjectId: { type: ObjectId, index: true }, stars: Number, comment: String },
  opts,
);
reviewSchema.index({ contractId: 1, authorId: 1 }, { unique: true });
export const Review = mongoose.model("Review", reviewSchema);

/** Unified ledger: pending/failed transactions (logIndex -1) plus indexed on-chain events. */
const ledgerSchema = new Schema(
  {
    txHash: String,
    logIndex: Number,
    status: { type: String, enum: ["PENDING", "CONFIRMED", "FAILED"] },
    kind: String,
    amountWei: { type: String, default: "0" },
    from: String,
    to: String,
    contractId: { type: ObjectId },
    project: { type: String, default: "" },
    userIds: [{ type: ObjectId, index: true }],
    at: { type: Date, default: Date.now },
    meta: Mixed,
  },
  opts,
);
ledgerSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
export const Ledger = mongoose.model("Ledger", ledgerSchema);

export const ChainEvent = mongoose.model(
  "ChainEvent",
  new Schema({ key: { type: String, unique: true } }),
);
export const IndexerState = mongoose.model(
  "IndexerState",
  new Schema({ key: { type: String, unique: true }, lastBlock: Number }),
);
