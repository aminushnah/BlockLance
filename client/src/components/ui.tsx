import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ExternalLink, Inbox, X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { mask } from "../lib/format";

export function Card({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-xl border border-line bg-card p-5 ${className}`}>
      {(title || action) && (
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-bold">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

const variants = {
  primary: "bg-cobalt text-frost hover:bg-abyss dark:hover:bg-cerulean",
  secondary: "border border-cerulean text-link hover:bg-tint",
  danger: "border border-red-700 text-red-700 hover:bg-red-50 dark:border-red-300 dark:text-red-300 dark:hover:bg-red-950",
};
export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
    />
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-sm font-semibold">
        {label} <span className="num text-xs font-normal text-muted">{hint}</span>
      </span>
      {children}
      {error && <span className="mt-1 block text-xs font-semibold text-red-700 dark:text-red-300">{error}</span>}
    </label>
  );
}

const green = "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200";
const amber = "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200";
const red = "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200";
const blue = "bg-ice text-cobalt dark:bg-cobalt dark:text-frost";
const gray = "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100";
const STATUS: Record<string, string> = {
  OPEN: blue, PENDING: amber, IN_PROGRESS: blue, SUBMITTED: blue, REVISION_REQUESTED: amber, APPROVED: green,
  REJECTED: red, DISPUTED: red, UNDER_REVIEW: amber, RESOLVED: green, COMPLETED: green, CANCELLED: gray,
  CONFIRMED: green, FAILED: red,
};
/** Status is always text plus colour. */
export const Status = ({ value }: { value: string }) => (
  <span className={`num inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS[value] ?? gray}`}>{value}</span>
);

export function ArbiterBadge() {
  const { user } = useApp();
  return (
    <span className={`rounded-full px-3 py-1 text-xs font-bold ${blue}`}>
      Acting Arbiter ({user.activeRole === "CLIENT" ? "Client" : "Freelancer"})
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={`m-auto max-h-[90vh] w-[calc(100%-2rem)] rounded-2xl border border-line bg-card p-6 text-ink backdrop:bg-abyss/70 ${wide ? "max-w-3xl" : "max-w-lg"}`}
    >
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" aria-label="Close" onClick={onClose} className="cursor-pointer rounded p-1 hover:bg-tint">
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-3">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="h-16 animate-pulse rounded-xl bg-tint" />
    ))}
  </div>
);

export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line px-6 py-10 text-center">
    <Inbox className="text-link" size={28} />
    <p className="font-bold">{title}</p>
    {hint && <p className="max-w-md text-sm text-muted">{hint}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
);

export const ErrorNote = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p role="alert" className={`rounded-lg px-3 py-2 text-sm font-semibold ${red}`}>{children}</p>
  ) : null;

export function ChainLink({ hash, address }: { hash?: string; address?: string }) {
  const { config } = useApp();
  const value = hash ?? address;
  if (!value || !config) return <>—</>;
  return (
    <a className="link num inline-flex items-center gap-1" target="_blank" rel="noreferrer" href={`${config.explorer}/${hash ? "tx" : "address"}/${value}`}>
      {mask(value)} <ExternalLink size={12} />
    </a>
  );
}

export const Kpi = ({ label, value, note }: { label: string; value: ReactNode; note?: string }) => (
  <Card>
    <p className="text-sm font-semibold text-muted">{label}</p>
    <p className="num mt-2 text-2xl font-semibold">{value}</p>
    {note && <p className="mt-1 text-xs text-muted">{note}</p>}
  </Card>
);

export function Preview({ file, onClose }: { file: { url: string; name: string; mime: string }; onClose: () => void }) {
  return (
    <Modal wide title={file.name} onClose={onClose}>
      {file.mime.startsWith("image/") ? <img src={file.url} alt={file.name} className="mx-auto max-h-[60vh]" />
        : file.mime.startsWith("video/") ? <video src={file.url} controls className="w-full" />
        : file.mime === "application/pdf" ? <iframe src={file.url} title={file.name} className="h-[60vh] w-full" />
        : <p className="text-sm text-muted">This file type cannot be previewed in the browser.</p>}
      <p className="mt-4 text-sm">
        <a className="link" href={file.url} target="_blank" rel="noreferrer">Open or download</a>
        <span className="text-muted"> · link valid for 30 days</span>
      </p>
    </Modal>
  );
}
