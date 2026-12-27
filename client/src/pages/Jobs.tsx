import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Star } from "lucide-react";
import { Button, Card, Empty, ErrorNote, Field, Modal, Skeleton, Status } from "../components/ui";
import { useApp, useData } from "../context/AppContext";
import { api } from "../lib/api";
import { day, eth, ethNum, mask, toWei } from "../lib/format";
import { CATEGORIES } from "./PostJob";

export default function Jobs() {
  const { user } = useApp();
  return user.activeRole === "CLIENT" ? <ClientJobs /> : <FindWork />;
}

const Skills = ({ list }: { list: string[] }) => (
  <div className="flex flex-wrap gap-1">{list.map((s) => <span key={s} className="rounded-full bg-tint px-2 py-0.5 text-xs font-semibold">{s}</span>)}</div>
);

function FindWork() {
  const [f, setF] = useState({ search: "", category: "", maxBudget: "", skills: "" });
  const [page, setPage] = useState(1);
  const [bidding, setBidding] = useState<any>(null);
  const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), page: String(page) });
  const { data, error, reload } = useData(`/jobs/open?${query}`);
  const set = (key: keyof typeof f, value: string) => { setF({ ...f, [key]: value }); setPage(1); };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[260px_1fr]">
      <Card title="Filters">
        <div className="space-y-4">
          <Field label="Search"><input className="input" value={f.search} onChange={(e) => set("search", e.target.value)} placeholder="Title or keyword" /></Field>
          <Field label="Category"><select className="input" value={f.category} onChange={(e) => set("category", e.target.value)}><option value="">All categories</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Max budget" hint={f.maxBudget ? `${f.maxBudget} ETH` : "Any"}>
            <input type="range" className="w-full accent-cerulean" min="0.001" max="10" step="0.001" value={f.maxBudget || "10"} onChange={(e) => set("maxBudget", e.target.value === "10" ? "" : e.target.value)} />
          </Field>
          <Field label="Skills"><input className="input" value={f.skills} onChange={(e) => set("skills", e.target.value)} placeholder="react, solidity" /></Field>
          <Button variant="secondary" className="w-full" onClick={() => { setF({ search: "", category: "", maxBudget: "", skills: "" }); setPage(1); }}>Reset filters</Button>
        </div>
      </Card>

      <div className="space-y-3">
        <ErrorNote>{error}</ErrorNote>
        {!data && !error && <Skeleton />}
        {data && !data.items.length && <Empty title="No open jobs match" hint="Widen your filters, or check back soon." />}
        {data?.items.map((j: any) => (
          <Card key={j._id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="font-bold">{j.title}</h3>
                <p className="text-xs text-muted">{j.category} · due <span className="num">{day(j.deadline)}</span> · {j.milestones.length} milestones</p>
              </div>
              <p className="num text-lg font-semibold">{eth(j.budgetWei)}</p>
            </div>
            <p className="my-3 line-clamp-3 text-sm whitespace-pre-line">{j.description}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Skills list={j.skills} />
              <div className="flex items-center gap-2">
                {j.myProposal && <Status value={j.myProposal.status} />}
                <Button disabled={j.myProposal?.status === "REJECTED"} onClick={() => setBidding(j)}>{j.myProposal ? "Edit proposal" : "Send proposal"}</Button>
              </div>
            </div>
          </Card>
        ))}
        {data && data.pages > 1 && (
          <nav className="flex items-center justify-center gap-3" aria-label="Pagination">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="num text-sm">{page} / {data.pages}</span>
            <Button variant="secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</Button>
          </nav>
        )}
      </div>
      {bidding && <ProposalModal job={bidding} onClose={() => setBidding(null)} onSaved={reload} />}
    </div>
  );
}

function ProposalModal({ job, onClose, onSaved }: { job: any; onClose: () => void; onSaved: () => void }) {
  const { user, toast } = useApp();
  const p = job.myProposal;
  const [bid, setBid] = useState(p ? String(ethNum(p.bidWei)) : "");
  const [duration, setDuration] = useState(String(p?.durationDays ?? 14));
  const [letter, setLetter] = useState(p?.coverLetter ?? "");
  const [error, setError] = useState("");
  const wei = toWei(bid);
  const bidOk = wei !== null && wei >= 10n ** 15n && wei <= BigInt(job.budgetWei);

  async function save() {
    try {
      await api(`/jobs/${job._id}/proposal`, "PUT", { bidWei: String(wei), durationDays: Number(duration), coverLetter: letter });
      toast({ status: "INFO", text: p ? "Proposal updated" : "Proposal sent" });
      onSaved();
      onClose();
    } catch (e: any) {
      setError(e.message);
    }
  }

  return (
    <Modal title={p ? "Edit Proposal" : "Send Proposal"} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{job.title} · budget <span className="num">{eth(job.budgetWei)}</span></p>
        {!user.walletAddress && <ErrorNote>Link a wallet first so you can be paid. <Link className="underline" to="/wallet">Open Wallet</Link></ErrorNote>}
        <Field label="Your bid (ETH)" error={bid && !bidOk ? "Between 0.001 ETH and the budget" : ""}><input className="input num" inputMode="decimal" value={bid} onChange={(e) => setBid(e.target.value)} /></Field>
        <Field label="Duration (days)"><input className="input num" type="number" min={1} max={365} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
        <Field label="Cover letter" hint={`${letter.length}/2000`}><textarea className="input" rows={6} maxLength={2000} value={letter} onChange={(e) => setLetter(e.target.value)} /></Field>
        <ErrorNote>{error}</ErrorNote>
        <Button className="w-full" disabled={!bidOk || !letter.trim() || !user.walletAddress} onClick={save}>{p ? "Save changes" : "Submit proposal"}</Button>
      </div>
    </Modal>
  );
}

function ClientJobs() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { run, sendTx } = useApp();
  const jobs = useData("/jobs/mine");
  const job = jobs.data?.find((j: any) => j._id === id) ?? (id ? undefined : jobs.data?.[0]);
  const proposals = useData(job ? `/jobs/${job._id}/proposals` : null);
  const [accepting, setAccepting] = useState<any>(null);
  const [sending, setSending] = useState(false);

  if (jobs.error) return <ErrorNote>{jobs.error}</ErrorNote>;
  if (!jobs.data) return <Skeleton />;
  if (!jobs.data.length) return <Empty title="You have not posted a job yet" hint="Post a job to start receiving proposals." action={<Link className="link" to="/post-job">Post a job</Link>} />;

  const openAccept = (p: any) => run(async () => setAccepting({ p, params: await api(`/proposals/${p._id}/lock-params`, "POST") }));
  async function lock() {
    const { jobRef, freelancer, amounts, totalWei } = accepting.params;
    setSending(true);
    const ok = await sendTx("lockFunds", [jobRef, freelancer, amounts], { value: BigInt(totalWei) });
    setSending(false);
    if (ok) setAccepting(null);
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[280px_1fr]">
      <Card title="Your jobs">
        <ul className="space-y-1">
          {jobs.data.map((j: any) => (
            <li key={j._id}>
              <button type="button" onClick={() => navigate(`/jobs/${j._id}`)} className={`w-full cursor-pointer rounded-lg p-3 text-left ${j._id === job?._id ? "bg-tint" : "hover:bg-tint"}`}>
                <p className="truncate text-sm font-bold">{j.title}</p>
                <p className="mt-1 flex items-center justify-between text-xs"><Status value={j.status} /><span className="num text-muted">{j.proposalCount} bids</span></p>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      {!job ? <Empty title="Job not found" /> : (
        <div className="min-w-0 space-y-4">
          <Card title={job.title} action={job.status === "OPEN" && <Button variant="danger" onClick={() => run(() => api(`/jobs/${job._id}/cancel`, "POST"), "Job cancelled")}>Cancel job</Button>}>
            <p className="num text-sm">{eth(job.budgetWei)} · due {day(job.deadline)}</p>
            <p className="my-2 text-sm whitespace-pre-line">{job.description}</p>
            <Skills list={job.skills} />
          </Card>
          <h3 className="font-bold">Compare proposals</h3>
          {proposals.loading && <Skeleton />}
          {proposals.data && !proposals.data.length && <Empty title="No proposals yet" hint="Freelancer bids appear here in real time." />}
          <div className="flex gap-4 overflow-x-auto pb-2">
            {proposals.data?.map((p: any) => (
              <Card key={p._id} className="w-72 shrink-0">
                <p className="font-bold">{p.freelancer.fullName}</p>
                <p className="text-xs text-muted">{p.freelancer.headline || "Freelancer"}</p>
                <p className="num mt-1 flex items-center gap-1 text-xs"><Star size={12} /> {p.freelancer.rating?.toFixed(1) ?? "New"} ({p.freelancer.reviews}) · {mask(p.freelancer.wallet)}</p>
                <p className="num mt-3 text-xl font-semibold">{eth(p.bidWei)}</p>
                <p className="num text-xs text-muted">{p.durationDays} days</p>
                <p className="my-3 max-h-40 overflow-y-auto text-sm whitespace-pre-line">{p.coverLetter}</p>
                <Status value={p.status} />
                {p.status === "PENDING" && job.status === "OPEN" && (
                  <div className="mt-3 flex gap-2">
                    <Button className="flex-1" onClick={() => openAccept(p)}>Accept bid</Button>
                    <Button variant="secondary" onClick={() => run(async () => { await api(`/proposals/${p._id}/reject`, "POST"); proposals.reload(); })}>Decline</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      {accepting && (
        <Modal title="Accept bid and lock escrow" onClose={() => setAccepting(null)}>
          <p className="text-sm">You will send <strong className="num">{eth(accepting.params.totalWei)}</strong> to the escrow contract for {accepting.p.freelancer.fullName}. It is released only as you approve milestones.</p>
          <ol className="num my-4 space-y-1 rounded-lg bg-tint p-3 text-sm">
            {accepting.params.amounts.map((a: string, i: number) => (
              <li key={i} className="flex justify-between gap-3"><span>{i + 1}. {job.milestones[i].title}</span><span>{eth(a)}</span></li>
            ))}
          </ol>
          <p className="mb-4 text-xs text-muted">Network gas is extra. The contract appears under Contracts once the transaction is confirmed.</p>
          <Button className="w-full" disabled={sending} onClick={lock}>{sending ? "Waiting for MetaMask…" : "Lock funds with MetaMask"}</Button>
        </Modal>
      )}
    </div>
  );
}
