import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArbiterBadge, Button, Card, ChainLink, Empty, ErrorNote, Field, Modal, Preview, Skeleton, Status } from "../components/ui";
import { useData, useApp } from "../context/AppContext";
import { api } from "../lib/api";
import { eth, ethNum, mask, when } from "../lib/format";

const VERDICTS = [
  { id: 0, key: "RELEASE", label: "Full Release to Freelancer" },
  { id: 1, key: "REFUND", label: "Full Refund to Client" },
  { id: 2, key: "SPLIT", label: "50/50 Split" },
];

export default function Disputes() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, error } = useData("/disputes");
  const selected = id ?? data?.items[0]?._id;

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Skeleton />;
  const chart = [...VERDICTS.map((v) => ({ name: v.label, value: ethNum(data.distribution[v.key]) })), { name: "Frozen/Active", value: ethNum(data.distribution.ACTIVE) }];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><ArbiterBadge /><span className="text-sm text-muted">Up to three arbiters vote and two matching votes decide. Parties can never vote on their own case.</span></div>
      <Card title="Frozen ETH Distribution">
        <ResponsiveContainer height={180}>
          <BarChart data={chart} layout="vertical" margin={{ left: 20 }}>
            <XAxis type="number" /><YAxis type="category" dataKey="name" width={170} />
            <Tooltip cursor={{ fill: "var(--tint)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" }} />
            <Bar dataKey="value" name="ETH" radius={[0, 4, 4, 0]}>
              {chart.map((c, i) => <Cell key={c.name} fill={i === 3 ? "var(--chart-edge)" : "var(--chart-1)"} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </Card>

      {!data.items.length ? (
        <Empty title="No disputes" hint="Your own disputes, and cases you are eligible to adjudicate, appear here." action={<Link className="link" to="/settings">Set arbiter availability</Link>} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[280px_1fr]">
          <Card title="Priority queue">
            <ul className="space-y-1">
              {data.items.map((d: any) => (
                <li key={d._id}>
                  <button type="button" onClick={() => navigate(`/disputes/${d._id}`)} className={`w-full cursor-pointer rounded-lg p-3 text-left ${d._id === selected ? "bg-tint" : "hover:bg-tint"}`}>
                    <p className="truncate text-sm font-bold">{d.title}</p>
                    <p className="num text-xs">{eth(d.frozenWei)} · {d.reason} · {d.votes}/3 votes</p>
                    <p className="mt-1 flex items-center gap-2 text-xs"><Status value={d.status} />{d.view === "ARBITER" ? "Arbiter case" : "Your contract"}</p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <CaseView id={selected} />
        </div>
      )}
    </div>
  );
}

function CaseView({ id }: { id: string }) {
  const { data: d, error, reload } = useData(`/disputes/${id}`);
  const { run, sendTx } = useApp();
  const [preview, setPreview] = useState<any>(null);
  const [confirm, setConfirm] = useState<(typeof VERDICTS)[number] | null>(null);
  const [question, setQuestion] = useState("");
  const [statement, setStatement] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!d) return <Skeleton />;
  const open = d.status !== "RESOLVED";

  async function addStatement() {
    const form = new FormData();
    form.append("text", statement);
    files.forEach((f) => form.append("files", f));
    if (await run(() => api(`/disputes/${id}/statement`, "POST", form), "Statement filed")) {
      setStatement("");
      setFiles([]);
      reload();
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <Card title={d.contract.title} action={<Status value={d.status} />}>
        <p className="text-sm"><strong>{d.reason}</strong>{d.otherDetail && `: ${d.otherDetail}`} · frozen <span className="num">{eth(d.frozenWei)}</span> · raised <span className="num">{when(d.raisedAt)}</span></p>
        {open && <p className="mt-2 text-sm text-muted"><span className="num">{d.votesCast}</span> of 3 votes cast. Without a decision by <span className="num">{when(d.deadline)}</span>, the funds are split 50/50.</p>}
        {d.awaitingEvidence && <p className="mt-2 rounded-lg bg-amber-100 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">Awaiting evidence: {d.clarification}</p>}
        {!open && <p className="mt-2 rounded-lg bg-tint p-3 text-sm font-semibold">Verdict: {VERDICTS.find((v) => v.key === d.verdict)?.label}{d.expired ? " · no decision within 30 days" : " · decided by the arbiter panel"}</p>}
        {d.votes.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {d.votes.map((v: any) => <li key={v.wallet}>{open ? "Your vote" : v.name ?? mask(v.wallet)}: <strong>{VERDICTS.find((x) => x.key === v.verdict)?.label}</strong></li>)}
          </ul>
        )}
        {d.canSettle && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="text-sm">The 30 days are over. This normally settles by itself; you can also do it now.</p>
            <Button onClick={() => sendTx("settleExpired", [d.contract.onchainId])}>Split 50/50 now</Button>
          </div>
        )}
        <ul className="num mt-3 space-y-1 text-xs">
          {d.contract.milestones.map((m: any, i: number) => <li key={i} className="flex justify-between gap-2"><span>{i + 1}. {m.title} · {eth(m.amountWei)}</span><Status value={m.status} /></li>)}
        </ul>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {(["CLIENT", "FREELANCER"] as const).map((side) => (
          <Card key={side} title={`${side === "CLIENT" ? "Client" : "Freelancer"} statement`}>
            <p className="mb-2 text-xs text-muted">{side === "CLIENT" ? d.contract.clientName : d.contract.freelancerName}</p>
            {!d.statements.some((s: any) => s.side === side) && <p className="text-sm text-muted">Nothing filed yet.</p>}
            {d.statements.filter((s: any) => s.side === side).map((s: any, i: number) => (
              <div key={i} className="mb-3 text-sm">
                <p className="num text-xs text-muted">{when(s.at)}</p>
                <p className="whitespace-pre-line">{s.text}</p>
                {s.files.map((f: any) => <button key={f._id} type="button" className="link block cursor-pointer" onClick={() => run(async () => setPreview(await api(`/disputes/${id}/files/${f._id}`)))}>{f.name}</button>)}
              </div>
            ))}
          </Card>
        ))}
      </div>

      {open && d.isParty && (
        <Card title="Add your statement and evidence">
          <div className="space-y-3">
            <Field label="Statement" hint={`${statement.length}/3000`}><textarea className="input" rows={3} maxLength={3000} value={statement} onChange={(e) => setStatement(e.target.value)} /></Field>
            <Field label="Evidence (10MB each)"><input className="input" type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} /></Field>
            <Button disabled={statement.trim().length < 10 || files.length > 5} onClick={addStatement}>File statement</Button>
          </div>
        </Card>
      )}

      {d.canVote && (
        <Card title="Your vote" action={<ArbiterBadge />}>
          <div className="flex flex-wrap gap-2">
            {VERDICTS.map((v) => <Button key={v.key} onClick={() => setConfirm(v)}>{v.label}</Button>)}
          </div>
          <div className="mt-4 flex gap-2">
            <input className="input" aria-label="Clarification question" placeholder="Ask both parties for clarification (10+ characters)" maxLength={1000} value={question} onChange={(e) => setQuestion(e.target.value)} />
            <Button variant="secondary" disabled={question.trim().length < 10} onClick={async () => { if (await run(() => api(`/disputes/${id}/clarification`, "POST", { question }), "Both parties notified")) { setQuestion(""); reload(); } }}>Request clarification</Button>
          </div>
        </Card>
      )}

      <Card title="Audit trail">
        <ol className="space-y-3">
          {d.audit.map((a: any) => (
            <li key={a._id} className="border-l-2 border-cerulean pl-3 text-sm">
              <p className="num text-xs text-muted">{when(a.at)} · {a.source === "CHAIN" ? "On-chain" : "Backend"}</p>
              <p>{a.action}</p>
              <p className="text-xs">{a.actor?.startsWith("0x") ? mask(a.actor) : a.actor} {a.txHash && <ChainLink hash={a.txHash} />}</p>
            </li>
          ))}
        </ol>
      </Card>

      {confirm && (
        <Modal title={confirm.label} onClose={() => setConfirm(null)}>
          <p className="mb-4 text-sm">This casts your one vote on <strong className="num">{eth(d.frozenWei)}</strong> with <code className="num">castVote()</code>. You cannot change it. The second matching vote moves the funds immediately. Votes are public on the blockchain.</p>
          <Button className="w-full" onClick={async () => { if (await sendTx("castVote", [d.contract.onchainId, confirm.id])) setConfirm(null); }}>Sign vote</Button>
        </Modal>
      )}
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
