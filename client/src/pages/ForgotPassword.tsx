import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button, ErrorNote, Field } from "../components/ui";
import { api } from "../lib/api";
import { AuthFrame } from "./Login";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/auth/forgot", "POST", { email });
      setSent(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Reset your password">
      {sent ? (
        <p role="status" className="text-center text-sm">If an account uses that email, a reset link is on its way. It works for 30 minutes.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" className="w-full" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link className="link" to="/login">Back to sign in</Link></p>
    </AuthFrame>
  );
}
