import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { Avatar, SignOut } from "../components/AppShell";
import { Button, Card, Field } from "../components/ui";
import { useApp } from "../context/AppContext";
import { api, download } from "../lib/api";
import { mask } from "../lib/format";

export default function Settings() {
  const { user, setUser, updateUser, setTheme, sendTx, run } = useApp();
  const [p, setP] = useState({ fullName: user.fullName, headline: user.headline, location: user.location, timezone: user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone });
  const set = (key: keyof typeof p) => (e: { target: { value: string } }) => setP({ ...p, [key]: e.target.value });
  const save = (e: FormEvent) => { e.preventDefault(); void run(() => updateUser(p), "Profile saved"); };
  const uploadAvatar = (file?: File) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    void run(async () => setUser(await api("/me/avatar", "POST", form)), "Avatar updated");
  };

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card title="Active Party Mode">
        <Segmented value={user.activeRole} options={[["CLIENT", "Client"], ["FREELANCER", "Freelancer"]]} onChange={(activeRole) => run(() => updateUser({ activeRole }))} />
        <div className="mt-4">
          <Toggle label="Acting Dispute Arbiter availability" hint="Signs an on-chain transaction. You can only take disputes raised after you opt in."
            checked={user.arbiterAvailable} onChange={(v) => sendTx("setArbiterAvailability", [v])} />
        </div>
        <Link className="link mt-3 inline-block text-sm" to="/role">Open Role Selection</Link>
      </Card>

      <Card title="Appearance">
        <Segmented value={user.theme} options={[["light", "Light (Alabaster Frost)"], ["dark", "Dark (Midnight Abyss)"]]} onChange={(t) => run(() => setTheme(t as "light" | "dark"))} />
      </Card>

      <Card title="Profile">
        <form onSubmit={save} className="space-y-3">
          <div className="flex items-center gap-4">
            <Avatar user={user} size="size-16" />
            <Field label="Avatar (PNG or JPG, 5MB)"><input className="input" type="file" accept=".png,.jpg,.jpeg" onChange={(e) => uploadAvatar(e.target.files?.[0])} /></Field>
          </div>
          <Field label="Display name"><input className="input" required minLength={2} maxLength={80} value={p.fullName} onChange={set("fullName")} /></Field>
          <Field label="Headline"><input className="input" maxLength={120} value={p.headline} onChange={set("headline")} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Location"><input className="input" maxLength={80} value={p.location} onChange={set("location")} /></Field>
            <Field label="Timezone"><input className="input" maxLength={60} value={p.timezone} onChange={set("timezone")} /></Field>
          </div>
          <p className="text-sm">Email: <strong>{user.email}</strong></p>
          <p className="flex items-center gap-2 text-sm"><ShieldCheck size={16} className="text-link" /> Password protected with bcrypt, cost factor 12</p>
          <Button type="submit">Save profile</Button>
        </form>
      </Card>

      <div className="space-y-4">
        <Card title="Notifications and real-time feed">
          <div className="space-y-3">
            {([["txAlerts", "Transaction alerts"], ["milestones", "Milestone updates"], ["disputes", "Dispute and arbiter notices"], ["proposals", "New proposals"], ["ledgerAutoSync", "Auto-sync Payment Ledger"]] as const).map(([key, label]) => (
              <Toggle key={key} label={label} checked={user.prefs[key]} onChange={(v) => run(() => updateUser({ prefs: { [key]: v } }))} />
            ))}
          </div>
        </Card>
        <Card title="Wallet security and session">
          <Toggle label="Require signature re-verification when the account or network changes" checked={user.prefs.reverifyOnChange} onChange={(v) => run(() => updateUser({ prefs: { reverifyOnChange: v } }))} />
          <p className="my-3 text-sm">Linked wallet: <span className="num">{mask(user.walletAddress)}</span> · <Link className="link" to="/wallet">Manage Wallet</Link></p>
          <Button variant="secondary" onClick={() => run(() => download("/me/export", "blocklance-account.json"))}>Export account data</Button>
          <SignOut />
        </Card>
      </div>
    </div>
  );
}

function Segmented({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" className="inline-flex flex-wrap rounded-lg border border-line p-1">
      {options.map(([id, label]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}
          className={`cursor-pointer rounded-md px-4 py-1.5 text-sm font-semibold ${value === id ? "bg-cobalt text-ice" : ""}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 text-sm">
      <span><span className="font-semibold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      <span className="flex items-center gap-2">
        <span className="num text-xs text-muted">{checked ? "On" : "Off"}</span>
        <input type="checkbox" role="switch" className="size-5 accent-cobalt dark:accent-cerulean" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      </span>
    </label>
  );
}
