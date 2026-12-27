import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button, ErrorNote, Field } from "../components/ui";
import { api } from "../lib/api";
import { AuthFrame } from "./Login";
import { PasswordRules, passwordOk } from "./Register";

export default function ResetPassword() {
  const token = useLocation().hash.slice(1); // in the fragment, so it never reaches server logs
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/auth/reset", "POST", { token, password });
      setDone(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title="Choose a new password">
      {done ? (
        <p role="status" className="text-center text-sm">Your password is changed and every device is signed out.</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="New password"><input className="input" type="password" required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <PasswordRules password={password} />
          <Field label="Confirm password" error={confirm && password !== confirm ? "Passwords do not match" : ""}>
            <input className="input" type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <ErrorNote>{error || (!token && "This link is incomplete. Request a new one.")}</ErrorNote>
          <Button type="submit" className="w-full" disabled={busy || !token || !passwordOk(password) || password !== confirm}>{busy ? "Saving…" : "Save password"}</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link className="link" to={done ? "/login" : "/forgot-password"}>{done ? "Sign in" : "Request a new link"}</Link></p>
    </AuthFrame>
  );
}
