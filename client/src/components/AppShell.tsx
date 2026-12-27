import { useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Bell, Briefcase, FilePlus2, FileSignature, LayoutDashboard, LogOut, Moon, PanelLeftClose, PanelLeftOpen,
  Scale, Settings, Sun, Wallet, BookOpenText, X, Gavel } from "lucide-react";
import { useApp, useData } from "../context/AppContext";
import { api } from "../lib/api";
import { mask, when } from "../lib/format";
import { switchChain } from "../lib/wallet";
import { Logo } from "./Logo";
import { Button, ChainLink, Empty, Status } from "./ui";

const TITLES: Record<string, [string, string]> = {
  dashboard: ["Overview", "Your activity across jobs, escrow and payments"],
  "post-job": ["Post a Job", "Define the scope, budget and milestones"],
  jobs: ["Jobs & Proposals", "Find work or compare bids"],
  contracts: ["Contracts & Milestones", "Escrow, delivery and approvals"],
  disputes: ["Dispute Resolution", "Peer arbitration, no external admin"],
  ledger: ["Payment Ledger", "Every escrow transaction in one place"],
  wallet: ["Wallet", "MetaMask connection and verification"],
  settings: ["Settings", "Workspace, profile and security"],
};

export function AppShell() {
  const app = useApp();
  const { user, config, wallet } = app;
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 1024);
  const [drawer, setDrawer] = useState(false);
  const section = useLocation().pathname.split("/")[1];
  const [title, subtitle] = TITLES[section] ?? TITLES.dashboard;
  const counts = useData("/counts").data;
  const dark = user.theme === "dark";
  const rightChain = !!config && wallet.chainId === config.chainId;

  const nav = [
    ["/dashboard", "Overview", LayoutDashboard],
    ...(user.activeRole === "CLIENT" ? [["/post-job", "Post Job", FilePlus2]] : []),
    ["/jobs", user.activeRole === "CLIENT" ? "My Jobs" : "Find Work", Briefcase],
    ["/contracts", "Contracts", FileSignature, counts?.activeContracts],
    ["/disputes", "Disputes", Scale, counts?.openDisputes],
    ["/ledger", "Ledger", BookOpenText],
    ["/wallet", "Wallet", Wallet],
    ["/settings", "Settings", Settings],
  ] as [string, string, typeof Bell, number?][];

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 flex h-18 items-center gap-4 border-b border-line bg-card px-4">
        <Logo kind="plaque" className="h-10 w-auto sm:h-14" />
        <div className="hidden min-w-0 border-l border-line pl-4 md:block">
          <h1 className="truncate font-bold">{title}</h1>
          <p className="truncate text-xs text-muted">{subtitle}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => config && app.run(() => switchChain(config.chainId))}
            title={rightChain ? "Connected to the required network" : "Switch network"}
            className={`num hidden cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold sm:block ${rightChain ? "border-line" : "border-amber-600 text-amber-800 dark:text-amber-300"}`}
          >
            {config?.chainId === 11155111 ? "Sepolia" : "Chain"} · {config?.chainId}{!rightChain && " · Switch"}
          </button>
          <NavLink to="/wallet" className="num hidden rounded-full bg-tint px-3 py-1.5 text-xs font-semibold lg:block">
            {mask(wallet.address)}
          </NavLink>
          <button type="button" aria-label={`Notifications, ${app.inbox.unread} unread`} onClick={() => setDrawer(true)} className="relative cursor-pointer rounded-lg p-2 hover:bg-tint">
            <Bell size={20} />
            {app.inbox.unread > 0 && <span className="num absolute -top-0.5 -right-0.5 rounded-full bg-cobalt px-1.5 text-[10px] text-frost">{app.inbox.unread}</span>}
          </button>
          <button type="button" aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => app.run(() => app.setTheme(dark ? "light" : "dark"))} className="cursor-pointer rounded-lg p-2 hover:bg-tint">
            {dark ? <Sun size={20} /> : <Moon size={20} />}
          </button>
        </div>
      </header>

      <aside className={`fixed top-18 bottom-0 left-0 z-20 flex flex-col border-r border-line bg-card p-3 transition-all ${collapsed ? "w-18" : "w-60"}`}>
        {collapsed && <NavLink to="/dashboard" className="mb-2 self-center"><Logo kind="emblem" className="h-9 w-auto" /></NavLink>}
        <nav className="flex-1 space-y-1 overflow-y-auto">
          {nav.map(([to, label, Icon, badge]) => (
            <NavLink key={to} to={to} title={label}
              className={({ isActive }) => `relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold ${isActive ? "bg-cobalt text-ice" : "hover:bg-tint"}`}>
              <Icon size={18} className="shrink-0" />
              {!collapsed && <span className="flex-1">{label}</span>}
              {!!badge && <span className={`num rounded-full bg-ice px-1.5 text-xs text-cobalt ${collapsed ? "absolute top-0 right-0" : ""}`}>{badge}</span>}
            </NavLink>
          ))}
        </nav>
        {!collapsed && (
          <NavLink to="/settings" className="mb-3 flex items-center gap-2 rounded-lg border border-line p-2 text-xs font-semibold">
            <Gavel size={16} className="text-link" />
            Acting Arbiter: {user.arbiterAvailable ? "Ready" : "Off"}
          </NavLink>
        )}
        <div className="flex items-center gap-2 border-t border-line pt-3">
          <Avatar user={user} />
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{user.fullName}</p>
              <p className="text-xs text-muted">{user.activeRole === "CLIENT" ? "Client" : "Freelancer"}</p>
            </div>
          )}
        </div>
        <SignOut compact={collapsed} />
        <button type="button" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="mt-1 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-tint">
          {collapsed ? <PanelLeftOpen size={18} /> : <><PanelLeftClose size={18} /> Collapse</>}
        </button>
      </aside>

      <main className={`p-4 transition-all lg:p-6 ${collapsed ? "ml-18" : "ml-60"}`}>
        <WalletBanner />
        <div className="mx-auto max-w-[1200px]">
          <Outlet />
        </div>
      </main>

      {drawer && <Drawer onClose={() => setDrawer(false)} />}
      <Toasts />
    </div>
  );
}

export function Avatar({ user, size = "size-9" }: { user: any; size?: string }) {
  return user.avatarUrl ? (
    <img src={user.avatarUrl} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
  ) : (
    <span className={`${size} grid shrink-0 place-items-center rounded-full bg-cobalt text-sm font-bold text-frost`}>
      {user.fullName.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function SignOut({ compact }: { compact?: boolean }) {
  const { logout, run } = useApp();
  const [confirm, setConfirm] = useState(false);
  const navigate = useNavigate();
  if (confirm) {
    return (
      <div className={`mt-2 flex gap-1 ${compact ? "flex-col" : ""}`}>
        <Button variant="danger" className="!px-2" onClick={() => run(async () => { await logout(); navigate("/login"); })}>Confirm</Button>
        <Button variant="secondary" className="!px-2" onClick={() => setConfirm(false)}>Cancel</Button>
      </div>
    );
  }
  return (
    <button type="button" onClick={() => setConfirm(true)} aria-label="Sign out" className="mt-2 flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-tint">
      <LogOut size={18} /> {!compact && "Sign Out"}
    </button>
  );
}

function WalletBanner() {
  const app = useApp();
  const { user, wallet, walletChanged } = app;
  const mismatch = !!user.walletAddress && !!wallet.address && wallet.address !== user.walletAddress;
  if (!walletChanged && !mismatch) return null;
  return (
    <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-600 bg-amber-100 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <span className="flex-1">
        {mismatch ? "MetaMask is on a different account from your linked wallet." : `Your wallet ${walletChanged} changed. Re-verify to confirm it is you.`}
      </span>
      <Button onClick={() => app.run(app.verifyWallet, "Wallet verified")}>Re-verify wallet</Button>
      {!user.prefs.reverifyOnChange && !mismatch && <Button variant="secondary" onClick={() => app.setWalletChanged(null)}>Dismiss</Button>}
    </div>
  );
}

function Drawer({ onClose }: { onClose: () => void }) {
  const { inbox, loadInbox, run } = useApp();
  const navigate = useNavigate();
  const mark = (path: string) => run(async () => { await api(path, "POST"); await loadInbox(); });
  return (
    <div className="fixed inset-0 z-40 bg-abyss/60" onClick={onClose}>
      <aside aria-label="Notifications" onClick={(e) => e.stopPropagation()} className="absolute top-0 right-0 flex h-full w-full max-w-sm flex-col border-l border-line bg-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-bold">Notifications</h2>
          <div className="flex items-center gap-3">
            <button type="button" className="link cursor-pointer text-sm disabled:opacity-50" disabled={!inbox.unread} onClick={() => mark("/notifications/read-all")}>Mark all read</button>
            <button type="button" aria-label="Close notifications" onClick={onClose} className="cursor-pointer"><X size={18} /></button>
          </div>
        </div>
        <ul className="flex-1 space-y-2 overflow-y-auto">
          {!inbox.items.length && <Empty title="No notifications yet" hint="Proposals, milestones and disputes will appear here." />}
          {inbox.items.map((n) => (
            <li key={n._id} className={`rounded-lg border border-line p-3 text-sm ${n.read ? "" : "bg-tint"}`}>
              <button type="button" className="w-full cursor-pointer text-left" onClick={async () => { await mark(`/notifications/${n._id}/read`); navigate(n.link); onClose(); }}>
                <p className="font-bold">{n.title} {!n.read && <span className="text-xs font-semibold text-link">· Unread</span>}</p>
                <p className="text-muted">{n.body}</p>
                <p className="num mt-1 text-xs text-muted">{when(n.createdAt)}</p>
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div aria-live="polite" className="fixed right-4 bottom-4 z-50 w-80 space-y-2">
      {toasts.map((t) => (
        <div key={t.id} className="rounded-xl border border-line bg-card p-3 text-sm shadow-lg">
          <div className="flex items-center justify-between gap-2">
            {t.status === "INFO" ? <span className="num rounded-md bg-tint px-2 text-xs font-semibold">INFO</span> : <Status value={t.status} />}
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="cursor-pointer"><X size={14} /></button>
          </div>
          <p className="mt-1">{t.text}</p>
          {t.hash && <ChainLink hash={t.hash} />}
        </div>
      ))}
    </div>
  );
}
