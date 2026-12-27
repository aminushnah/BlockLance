import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Flag, Lock, Star } from "lucide-react";
import { Button, Card, ChainLink, Empty, ErrorNote, Field, Kpi, Modal, Preview, Skeleton, Status } from "../components/ui";
import { useApp, useData } from "../context/AppContext";
import { api } from "../lib/api";
import { eth, mask, when } from "../lib/format";

const DELIVERABLES = ".pdf,.zip,.doc,.docx,.jpg,.jpeg,.png,.mp4";

export default function Contracts() {
  const { id } = useParams();
  const navigate = useNavigate();
  const list = useData("/contracts");
  const selected = id ?? list.data?.[0]?._id;
  const detail = useData(selected ? `/contracts/${selected}` : null);

  if (list.error) return <ErrorNote>{list.error}</ErrorNote>;
  if (!list.data) return <Skeleton />;
  if (!list.data.length) return <Empty title="No contracts yet" hint="A contract is created when a client accepts a bid and the escrow transaction is confirmed." />;

  return (
    <div className="space-y-4">
      <Field label="Contract">
        <select className="input" value={selected} onChange={(e) => navigate(`/contracts/${e.target.value}`)}>
          {list.data.map((c: any) => <option key={c._id} value={c._id}>{c.title} · {c.status}</option>)}
        </select>
      </Field>
      <ErrorNote>{detail.error}</ErrorNote>
      {detail.loading && <Skeleton rows={4} />}
      {detail.data && <Detail c={detail.data} reload={detail.reload} />}
    </div>
  );
}

function Detail({ c, reload }: { c: any; reload: () => void }) {
  const { user, config, sendTx, run } = useApp();
  const navigate = useNavigate();
  const isClient = c.client.id === user.id;
  const active = c.status === "IN_PROGRESS";
  const [modal, setModal] = useState<null | { type: "deliver" | "revise" | "dispute" | "review"; index: number }>(null);
  const [preview, setPreview] = useState<any>(null);
  const locked = BigInt(c.totalWei) - BigInt(c.releasedWei) - BigInt(c.refundedWei);
  const frozen = c.status === "DISPUTED" ? locked : 0n;
  const reviewed = c.reviews.some((r: any) => r.authorId === user.id);
  const closed = c.status === "COMPLETED" || c.status === "RESOLVED";

  return (
    <>
      {!c.reconciled && <ErrorNote>The network is unreachable. Figures show the last indexed state.</ErrorNote>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{c.title}</h2>
          <p className="flex flex-wrap items-center gap-2 text-sm"><Status value={c.status} /> Escrow contract <ChainLink address={config?.escrowAddress} /> <span className="num text-muted">#{c.onchainId}</span></p>
        </div>
        <div className="flex gap-2">
          {c.dispute && <Button variant="secondary" onClick={() => navigate(`/disputes/${c.dispute._id}`)}>View dispute</Button>}
          {active && <Button variant="danger" onClick={() => setModal({ type: "dispute", index: 0 })}><Flag size={14} /> Flag dispute</Button>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Kpi label="Total" value={eth(c.totalWei)} />
        <Kpi label="Escrow locked" value={eth(locked - frozen)} />
        <Kpi label="Released" value={eth(c.releasedWei)} note={c.refundedWei !== "0" ? `Refunded ${eth(c.refundedWei)}` : undefined} />
        <Kpi label="Frozen" value={eth(frozen)} />
      </div>

      <Card title="Parties">
        <div className="grid gap-3 sm:grid-cols-2">
          {([["Client", c.client], ["Freelancer", c.freelancer]] as const).map(([role, p]) => (
            <div key={role} className="rounded-lg bg-tint p-3">
              <p className="text-xs font-semibold text-muted">{role}{p.id === user.id && " (you)"}</p>
              <p className="font-bold">{p.fullName}</p>
              <p className="num text-xs">{mask(p.wallet)}</p>
            </div>
          ))}
        </div>
      </Card>

      {closed && (
        <Card title="Mutual review">
          {c.reviews.map((r: any) => (
            <p key={r._id} className="mb-2 text-sm"><strong className="num">{r.stars}/5</strong> from {r.authorId === c.client.id ? "the client" : "the freelancer"}{r.comment && `: ${r.comment}`}</p>
          ))}
          {!reviewed && <Button onClick={() => setModal({ type: "review", index: 0 })}><Star size={14} /> Leave a review</Button>}
        </Card>
      )}

      <ol className="space-y-3">
        {c.milestones.map((m: any, i: number) => {
          const blocked = i > 0 && c.milestones[i - 1].status !== "APPROVED";
          const hasFiles = m.files.length > 0;
          return (
            <li key={i}>
              <Card>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="num grid size-8 place-items-center rounded-full bg-tint font-semibold">{i + 1}</span>
                  <p className="min-w-0 flex-1 font-bold">{m.title}</p>
                  <span className="num font-semibold">{eth(m.amountWei)}</span>
                  <Status value={m.status} />
                </div>
                {blocked && <p className="mt-2 flex items-center gap-1 text-sm text-muted"><Lock size={14} /> Locked until milestone {i} is approved.</p>}
                {m.notes && <p className="mt-3 text-sm whitespace-pre-line">{m.notes}</p>}
                {hasFiles && m.files.map((f: any) => (
                  <button key={f._id} type="button" className="link mt-1 block cursor-pointer text-sm" onClick={() => run(async () => setPreview(await api(`/contracts/${c._id}/files/${f._id}`)))}>
                    Preview {f.name} <span className="num">({(f.size / 1048576).toFixed(1)} MB)</span>
                  </button>
                ))}
                {m.feedback && <p className="mt-2 rounded-lg bg-tint p-2 text-sm"><strong>Revision feedback:</strong> {m.feedback}</p>}
                {m.approveTxHash && <p className="mt-2 text-sm">Released {when(m.approvedAt)} · <ChainLink hash={m.approveTxHash} /></p>}
                {active && !blocked && (
                  <div className="mt-3 flex gap-2">
                    {!isClient && (m.status === "PENDING" || m.status === "REVISION_REQUESTED") && <Button onClick={() => setModal({ type: "deliver", index: i })}>Deliver milestone</Button>}
                    {isClient && m.status === "SUBMITTED" && (
                      <>
                        <Button onClick={() => sendTx("approveMilestone", [c.onchainId, i], { contractId: c._id })}>Approve and release</Button>
                        <Button variant="secondary" onClick={() => setModal({ type: "revise", index: i })}>Request revision</Button>
                      </>
                    )}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ol>

      {modal?.type === "deliver" && <Deliver c={c} index={modal.index} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.type === "revise" && <Revise c={c} index={modal.index} onClose={() => setModal(null)} />}
      {modal?.type === "dispute" && <RaiseDispute c={c} onClose={() => setModal(null)} />}
      {modal?.type === "review" && <Review c={c} onClose={() => setModal(null)} onSaved={reload} />}
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

function Deliver({ c, index, onClose, onSaved }: { c: any; index: number; onClose: () => void; onSaved: () => void }) {
  const { sendTx, run } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const tooBig = !!file && file.size > 50 * 1048576;

  async function submit() {
    setBusy(true);
    const form = new FormData();
    form.append("notes", notes);
    form.append("file", file!);
    const uploaded = await run(() => api(`/contracts/${c._id}/milestones/${index}/submission`, "POST", form));
    if (uploaded && (await sendTx("deliverMilestone", [c.onchainId, index], { contractId: c._id }))) onClose();
    onSaved();
    setBusy(false);
  }

  return (
    <Modal title={`Deliver milestone ${index + 1}`} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Deliverable (max 50MB)" error={tooBig ? "File is larger than 50MB" : ""}>
          <input className="input" type="file" accept={DELIVERABLES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Delivery notes" hint={`${notes.length}/2000`}><textarea className="input" rows={4} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <Button className="w-full" disabled={busy || !file || tooBig || !notes.trim()} onClick={submit}>{busy ? "Submitting…" : "Upload and sign delivery"}</Button>
      </div>
    </Modal>
  );
}

function Revise({ c, index, onClose }: { c: any; index: number; onClose: () => void }) {
  const { sendTx, run } = useApp();
  const [feedback, setFeedback] = useState("");
  async function submit() {
    if (await run(() => api(`/contracts/${c._id}/milestones/${index}/feedback`, "PUT", { feedback }))) {
      if (await sendTx("requestRevision", [c.onchainId, index], { contractId: c._id })) onClose();
    }
  }
  return (
    <Modal title="Request revision" onClose={onClose}>
      <Field label="What needs to change?"><textarea className="input" rows={4} maxLength={2000} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></Field>
      <Button className="mt-4 w-full" disabled={feedback.trim().length < 5} onClick={submit}>Send and reopen milestone</Button>
    </Modal>
  );
}

function RaiseDispute({ c, onClose }: { c: any; onClose: () => void }) {
  const { sendTx, run } = useApp();
  const [reason, setReason] = useState("Quality");
  const [otherDetail, setOther] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const badFiles = files.length > 5 || files.some((f) => f.size > 10 * 1048576);
  const ready = description.trim().length >= 50 && !badFiles && (reason !== "Other" || !!otherDetail.trim());

  async function submit() {
    const form = new FormData();
    Object.entries({ reason, otherDetail, description }).forEach(([k, v]) => form.append(k, v));
    files.forEach((f) => form.append("files", f));
    if (await run(() => api(`/contracts/${c._id}/dispute`, "POST", form))) {
      if (await sendTx("raiseDispute", [c.onchainId], { contractId: c._id })) onClose();
    }
  }

  return (
    <Modal title="Flag a dispute" onClose={onClose}>
      <div className="space-y-4">
        <p className="rounded-lg bg-tint p-3 text-sm">This freezes the remaining escrow on-chain until two of up to three peer arbiters agree. After 30 days without a decision, it is split 50/50.</p>
        <Field label="Reason"><select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>{["Quality", "Scope", "Payment", "Communication", "Other"].map((r) => <option key={r}>{r}</option>)}</select></Field>
        {reason === "Other" && <Field label="Detail"><input className="input" maxLength={200} value={otherDetail} onChange={(e) => setOther(e.target.value)} /></Field>}
        <Field label="Description" hint={`${description.trim().length} (min 50)`}><textarea className="input" rows={5} maxLength={3000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Evidence (up to 5 files, 10MB each)" error={badFiles ? "Too many files, or one is over 10MB" : ""}>
          <input className="input" type="file" multiple accept={DELIVERABLES} onChange={(e) => setFiles([...(e.target.files ?? [])])} />
        </Field>
        <Button variant="danger" className="w-full" disabled={!ready} onClick={submit}>Upload and freeze escrow</Button>
      </div>
    </Modal>
  );
}

function Review({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: () => void }) {
  const { run } = useApp();
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  return (
    <Modal title="Leave a review" onClose={onClose}>
      <div role="radiogroup" aria-label="Rating" className="mb-4 flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} stars`} onClick={() => setStars(n)} className="cursor-pointer">
            <Star className={n <= stars ? "fill-cerulean text-cerulean" : "text-muted"} />
          </button>
        ))}
        <span className="num ml-2">{stars}/5</span>
      </div>
      <Field label="Comment" hint={`${comment.length}/1000`}><textarea className="input" rows={4} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <Button className="mt-4 w-full" disabled={!stars} onClick={async () => { if (await run(() => api(`/contracts/${c._id}/review`, "POST", { stars, comment }), "Review posted")) { onSaved(); onClose(); } }}>Post review</Button>
    </Modal>
  );
}
