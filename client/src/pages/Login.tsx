import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "../components/Logo";
import { Button, ErrorNote, Field } from "../components/ui";
import { useApp } from "../context/AppContext";
import { api } from "../lib/api";

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-card p-8">
        <div className="flex justify-center"><Logo kind="vertical" className="h-32 w-auto" /></div>
        <h1 className="my-4 text-center text-xl font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export default function Login() {
  const { setUser } = useApp();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [locked, setLocked] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (locked <= 0) return;
    const t = setTimeout(() => setLocked(locked - 1), 1000);
    return () => clearTimeout(t);
  }, [locked]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setUser((await api("/auth/login", "POST", { email, password })).user);
    } catch (err: any) {
      if (err.status === 423) setLocked(err.data.retryAfter);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {locked > 0 ? (
          <ErrorNote>Too many failed attempts. Try again in <span className="num">{locked}s</span>.</ErrorNote>
        ) : (
          <ErrorNote>{error !== "Too many failed attempts" && error}</ErrorNote>
        )}
        <Button type="submit" className="w-full" disabled={busy || locked > 0}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      <p className="mt-4 text-center text-sm"><Link className="link" to="/forgot-password">Forgot your password?</Link></p>
      <p className="mt-2 text-center text-sm">New to Blocklance? <Link className="link" to="/register">Create an account</Link></p>
    </AuthFrame>
  );
}
