import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Briefcase, Code2, Scale } from "lucide-react";
import { Toasts } from "../components/AppShell";
import { Logo } from "../components/Logo";
import { Button } from "../components/ui";
import { useApp } from "../context/AppContext";

const ROLES = [
  { id: "CLIENT", name: "Client", icon: Briefcase, text: "Post jobs, fund milestone escrow and approve work." },
  { id: "FREELANCER", name: "Freelancer", icon: Code2, text: "Find work, send proposals, deliver and get paid in ETH." },
] as const;

export default function RoleSelect() {
  const { user, updateUser, run } = useApp();
  const [role, setRole] = useState<string>(user.activeRole);
  const navigate = useNavigate();
  const chosen = ROLES.find((r) => r.id === role)!;
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-2xl text-center">
        <Logo kind="vertical" className="h-32 w-auto" />
        <h1 className="my-4 text-2xl font-bold">Choose your workspace</h1>
        <div role="radiogroup" aria-label="Workspace role" className="grid gap-4 sm:grid-cols-2">
          {ROLES.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={role === r.id} onClick={() => setRole(r.id)}
              className={`cursor-pointer rounded-2xl border-2 bg-card p-6 text-left ${role === r.id ? "border-cobalt bg-tint dark:border-sky-horizon" : "border-line"}`}>
              <r.icon className="text-link" />
              <p className="mt-3 text-lg font-bold">{r.name} workspace {role === r.id && <span className="text-xs text-link">· Selected</span>}</p>
              <p className="mt-1 text-sm text-muted">{r.text}</p>
            </button>
          ))}
        </div>
        <p className="mx-auto mt-4 flex max-w-xl gap-2 rounded-xl border border-line bg-tint p-3 text-left text-sm">
          <Scale size={18} className="mt-0.5 shrink-0" />
          Strict two-party model: there is no platform admin. Up to three peer arbiters, none of them a party to the contract, vote on a dispute. With no decision in 30 days, the funds are split 50/50.
        </p>
        <Button className="mt-4 w-full max-w-xs" onClick={async () => (await run(() => updateUser({ activeRole: role }))) && navigate("/dashboard")}>
          Continue as {chosen.name}
        </Button>
        <p className="mt-2 text-xs text-muted">You can switch the active workspace role anytime in Settings.</p>
      </div>
      <Toasts />
    </main>
  );
}
