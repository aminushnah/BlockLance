import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2, X } from "lucide-react";
import { Button, Card, ErrorNote, Field } from "../components/ui";
import { useApp } from "../context/AppContext";
import { api } from "../lib/api";
import { eth, toWei } from "../lib/format";

export const CATEGORIES = ["Smart Contracts", "Web Development", "Mobile", "Design", "Writing", "Data", "Marketing"];

export default function PostJob() {
  const [f, setF] = useState({ title: "", description: "", category: CATEGORIES[0], deadline: "", budget: "" });
  const [skills, setSkills] = useState<string[]>([]);
  const [skill, setSkill] = useState("");
  const [milestones, setMilestones] = useState([{ title: "", amount: "" }]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { toast } = useApp();
  const navigate = useNavigate();
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });

  const budget = toWei(f.budget);
  const allocated = milestones.reduce((a, m) => a + (toWei(m.amount) ?? 0n), 0n);
  const remaining = (budget ?? 0n) - allocated;
  const deadlineOk = !!f.deadline && new Date(f.deadline).getTime() >= Date.now() + 86_400_000;
  const checks: [string, boolean][] = [
    ["Title and description", !!f.title.trim() && !!f.description.trim()],
    ["Deadline at least 24h ahead", deadlineOk],
    ["Budget at least 0.001 ETH", budget !== null && budget >= 10n ** 15n],
    ["Every milestone named and funded", milestones.every((m) => m.title.trim() && (toWei(m.amount) ?? 0n) > 0n)],
    ["Milestones equal the budget", budget !== null && remaining === 0n],
  ];

  const addSkill = () => {
    const s = skill.trim();
    if (s && skills.length < 10 && !skills.some((x) => x.toLowerCase() === s.toLowerCase())) setSkills([...skills, s]);
    setSkill("");
  };
  const editMilestone = (i: number, key: "title" | "amount", value: string) =>
    setMilestones(milestones.map((m, j) => (j === i ? { ...m, [key]: value } : m)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const job = await api("/jobs", "POST", {
        title: f.title, description: f.description, category: f.category, skills,
        deadline: new Date(f.deadline).toISOString(), budgetWei: String(budget),
        milestones: milestones.map((m) => ({ title: m.title, amountWei: String(toWei(m.amount)) })),
      });
      toast({ status: "INFO", text: "Job published" });
      navigate(`/jobs/${job._id}`);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <Card title="Job details">
          <div className="space-y-4">
            <Field label="Title" hint={`${f.title.length}/100`}><input className="input" maxLength={100} required value={f.title} onChange={set("title")} /></Field>
            <Field label="Description" hint={`${f.description.length}/5000`}><textarea className="input" rows={7} maxLength={5000} required value={f.description} onChange={set("description")} /></Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Category"><select className="input" value={f.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field label="Deadline" error={f.deadline && !deadlineOk ? "Pick a time 24h or more ahead" : ""}><input className="input num" type="datetime-local" required value={f.deadline} onChange={set("deadline")} /></Field>
              <Field label="Budget (ETH)"><input className="input num" inputMode="decimal" required value={f.budget} onChange={set("budget")} placeholder="0.5" /></Field>
            </div>
            <Field label="Skills" hint={`${skills.length}/10`}>
              <div className="flex gap-2">
                <input className="input" value={skill} maxLength={30} onChange={(e) => setSkill(e.target.value)} placeholder="Type a skill, press Enter"
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSkill(); } }} />
                <Button variant="secondary" onClick={addSkill} disabled={skills.length >= 10}>Add</Button>
              </div>
            </Field>
            <div className="flex flex-wrap gap-2">
              {skills.map((s) => (
                <button key={s} type="button" aria-label={`Remove ${s}`} onClick={() => setSkills(skills.filter((x) => x !== s))} className="flex cursor-pointer items-center gap-1 rounded-full bg-tint px-3 py-1 text-xs font-semibold">
                  {s} <X size={12} />
                </button>
              ))}
            </div>
          </div>
        </Card>
        <Card title="Sequential milestones" action={<Button variant="secondary" disabled={milestones.length >= 10} onClick={() => setMilestones([...milestones, { title: "", amount: "" }])}><Plus size={14} /> Add</Button>}>
          <ol className="space-y-2">
            {milestones.map((m, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="num w-6 text-sm text-muted">{i + 1}</span>
                <input className="input" aria-label={`Milestone ${i + 1} title`} maxLength={100} placeholder="Deliverable" value={m.title} onChange={(e) => editMilestone(i, "title", e.target.value)} />
                <input className="input num !w-36" aria-label={`Milestone ${i + 1} amount in ETH`} inputMode="decimal" placeholder="ETH" value={m.amount} onChange={(e) => editMilestone(i, "amount", e.target.value)} />
                <button type="button" aria-label={`Remove milestone ${i + 1}`} disabled={milestones.length === 1} onClick={() => setMilestones(milestones.filter((_, j) => j !== i))} className="cursor-pointer p-1 disabled:opacity-30"><Trash2 size={16} /></button>
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <Card title="Escrow Budget Check" className="bg-tint! lg:sticky lg:top-22">
        <dl className="num space-y-1 text-sm">
          <Row label="Budget" value={eth(budget ?? 0n)} />
          <Row label="Allocated" value={eth(allocated)} />
          <Row label={remaining < 0n ? "Over by" : "Unallocated"} value={eth(remaining < 0n ? -remaining : remaining)} />
        </dl>
        <ul className="my-4 space-y-1 text-sm">
          {checks.map(([label, ok]) => <li key={label}><strong>{ok ? "✓" : "✗"}</strong> {label}<span className="sr-only">{ok ? " passed" : " not yet"}</span></li>)}
        </ul>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" className="mt-2 w-full" disabled={busy || checks.some(([, ok]) => !ok)}>{busy ? "Publishing…" : "Publish job"}</Button>
        <p className="mt-2 text-xs text-muted">No ETH moves until you accept a bid.</p>
      </Card>
    </form>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-2"><dt>{label}</dt><dd className="font-semibold">{value}</dd></div>
);
