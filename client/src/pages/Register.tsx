import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, Circle } from "lucide-react";
import { Button, ErrorNote, Field } from "../components/ui";
import { useApp } from "../context/AppContext";
import { api } from "../lib/api";
import { AuthFrame } from "./Login";

// Mirrors the server schema in server/src/routes/auth.ts
const RULES: [string, (p: string) => boolean][] = [
  ["12 to 72 characters", (p) => p.length >= 12 && new TextEncoder().encode(p).length <= 72],
  ["A lowercase letter", (p) => /[a-z]/.test(p)],
  ["An uppercase letter", (p) => /[A-Z]/.test(p)],
  ["A number", (p) => /\d/.test(p)],
  ["A symbol", (p) => /[^A-Za-z0-9]/.test(p)],
];

export const passwordOk = (p: string) => RULES.every(([, test]) => test(p));

export const PasswordRules = ({ password }: { password: string }) => (
  <ul className="grid grid-cols-2 gap-1 text-xs" aria-label="Password requirements">
    {RULES.map(([label, test]) => {
      const ok = test(password);
      return (
        <li key={label} className={`flex items-center gap-1 ${ok ? "font-semibold text-green-800 dark:text-green-300" : "text-muted"}`}>
          {ok ? <Check size={13} /> : <Circle size={9} />} {label}<span className="sr-only">{ok ? " met" : " not met"}</span>
        </li>
      );
    })}
  </ul>
);

export default function Register() {
  const { setUser } = useApp();
  const [f, setF] = useState({ fullName: "", email: "", password: "", confirmPassword: "", role: "CLIENT" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  const valid = passwordOk(f.password) && f.password === f.confirmPassword;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setUser((await api("/auth/register", "POST", f)).user);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Create your account">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Full name"><input className="input" required minLength={2} maxLength={80} autoComplete="name" value={f.fullName} onChange={set("fullName")} /></Field>
        <Field label="Email"><input className="input" type="email" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Password"><input className="input" type="password" required autoComplete="new-password" value={f.password} onChange={set("password")} /></Field>
        <PasswordRules password={f.password} />
        <Field label="Confirm password" error={f.confirmPassword && f.password !== f.confirmPassword ? "Passwords do not match" : ""}>
          <input className="input" type="password" required autoComplete="new-password" value={f.confirmPassword} onChange={set("confirmPassword")} />
        </Field>
        <Field label="Default role">
          <select className="input" value={f.role} onChange={set("role")}><option value="CLIENT">Client</option><option value="FREELANCER">Freelancer</option></select>
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" className="w-full" disabled={busy || !valid}>{busy ? "Creating…" : "Create account"}</Button>
      </form>
      <p className="mt-4 text-center text-sm">Already registered? <Link className="link" to="/login">Sign in</Link></p>
    </AuthFrame>
  );
}
