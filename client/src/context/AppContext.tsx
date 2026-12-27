import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { formatEther, getAddress } from "ethers";
import { io } from "socket.io-client";
import { API, api, clearToken, getToken, refreshSession } from "../lib/api";
import { connectAccount, escrowWith, hasWallet, provider, walletError } from "../lib/wallet";

export type Toast = { id: string; status: "PENDING" | "CONFIRMED" | "FAILED" | "INFO"; text: string; hash?: string };
type Config = { chainId: number; escrowAddress: string; explorer: string };
type Wallet = { address: string | null; chainId: number | null; balance: string | null };

function useAppState() {
  const [user, setUser] = useState<any>(null);
  const [booting, setBooting] = useState(true);
  const [config, setConfig] = useState<Config | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [inbox, setInbox] = useState<{ items: any[]; unread: number }>({ items: [], unread: 0 });
  const [syncTick, setSyncTick] = useState(0);
  const [wallet, setWallet] = useState<Wallet>({ address: null, chainId: null, balance: null });
  const [walletChanged, setWalletChanged] = useState<string | null>(null);
  const userRef = useRef(user);
  userRef.current = user;

  const dismiss = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((t: Omit<Toast, "id"> & { id?: string }) => {
    const id = t.id ?? t.hash ?? crypto.randomUUID();
    setToasts((all) => [...all.filter((x) => x.id !== id), { ...t, id }].slice(-4));
    if (t.status !== "PENDING") setTimeout(() => dismiss(id), 8000);
  }, [dismiss]);

  const loadInbox = useCallback(() => api("/notifications").then(setInbox).catch(() => {}), []);

  const readWallet = useCallback(async () => {
    if (!hasWallet()) return;
    const accounts: string[] = await window.ethereum.request({ method: "eth_accounts" });
    const chainId = Number(await window.ethereum.request({ method: "eth_chainId" }));
    const address = accounts[0] ? getAddress(accounts[0]) : null;
    const balance = address ? formatEther(await provider().getBalance(address)) : null;
    setWallet({ address, chainId, balance });
  }, []);

  useEffect(() => {
    api<Config>("/config").then(setConfig).catch(() => toast({ status: "FAILED", text: "Cannot reach the Blocklance API" }));
    refreshSession().then(setUser).catch(() => {}).finally(() => setBooting(false));
  }, [toast]);

  useEffect(() => {
    void readWallet();
    if (!hasWallet()) return;
    const changed = (what: string) => () => {
      setWalletChanged(what);
      void readWallet();
    };
    const onAccounts = changed("account"), onChain = changed("network");
    window.ethereum.on("accountsChanged", onAccounts);
    window.ethereum.on("chainChanged", onChain);
    return () => {
      window.ethereum.removeListener("accountsChanged", onAccounts);
      window.ethereum.removeListener("chainChanged", onChain);
    };
  }, [readWallet]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", (user?.theme ?? localTheme()) === "dark");
  }, [user?.theme]);

  useEffect(() => {
    if (!user?.id) return;
    void loadInbox();
    const socket = io(API, { auth: (cb) => cb({ token: getToken() }) });
    socket.on("notification", (n) => {
      void loadInbox();
      toast({ status: "INFO", text: n.title, id: n._id });
    });
    socket.on("tx", (t) => {
      if (userRef.current?.prefs.txAlerts) {
        toast({ hash: t.txHash, status: t.status, text: t.status === "CONFIRMED" ? "Transaction confirmed" : "Transaction failed" });
      } else dismiss(t.txHash);
      void readWallet();
    });
    socket.on("sync", () => {
      setSyncTick((n) => n + 1);
      api("/me").then(setUser).catch(() => {});
    });
    // The server rejects an expired token; refresh it and reconnect.
    socket.on("connect_error", () => void refreshSession().then((u) => u && setTimeout(() => socket.connect(), 1000)));
    return () => {
      socket.disconnect();
    };
  }, [user?.id, loadInbox, toast, dismiss, readWallet]);

  const logout = async () => {
    await api("/auth/logout", "POST");
    clearToken();
    setUser(null);
  };

  const updateUser = async (patch: object) => setUser(await api("/me", "PATCH", patch));

  const setTheme = (theme: "light" | "dark") => {
    try {
      localStorage.setItem("theme", theme);
    } catch { /* storage can be unavailable */ }
    document.documentElement.classList.toggle("dark", theme === "dark");
    return updateUser({ theme });
  };

  /** EIP-4361 signature: binds the current account and clears the re-verification banner. */
  const verifyWallet = async () => {
    const address = await connectAccount();
    const { message } = await api("/wallet/nonce", "POST", { address });
    const signature = await (await provider().getSigner()).signMessage(message);
    setUser(await api("/wallet/verify", "POST", { signature }));
    setWalletChanged(null);
    await readWallet();
  };

  /** Sends an escrow transaction and tracks it through PENDING, CONFIRMED or FAILED. */
  const sendTx = async (
    action: string,
    args: unknown[],
    opts: { value?: bigint; contractId?: string } = {},
  ): Promise<boolean> => {
    try {
      if (!config) throw new Error("App configuration is still loading");
      const address = await connectAccount();
      if (!user.walletAddress) throw new Error("Link your wallet on the Wallet screen first");
      if (address !== user.walletAddress) throw new Error("Switch MetaMask to your linked account");
      if (walletChanged && user.prefs.reverifyOnChange) throw new Error("Re-verify your wallet before sending transactions");
      if (Number(await window.ethereum.request({ method: "eth_chainId" })) !== config.chainId) {
        throw new Error("Switch to the correct network first");
      }
      const contract = await escrowWith(config.escrowAddress);
      const tx = await contract[action](...args, opts.value ? { value: opts.value } : {});
      toast({ status: "PENDING", text: `${action} submitted`, hash: tx.hash });
      await api("/tx", "POST", { hash: tx.hash, action, contractId: opts.contractId });
      return true;
    } catch (e) {
      toast({ status: "FAILED", text: walletError(e) });
      return false;
    }
  };

  /** Runs an async UI action and reports any failure as a toast. */
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      if (success) toast({ status: "INFO", text: success });
      setSyncTick((n) => n + 1);
      return true;
    } catch (e) {
      toast({ status: "FAILED", text: walletError(e) });
      return false;
    }
  };

  return { user, setUser, booting, config, toasts, toast, dismiss, inbox, loadInbox, syncTick, wallet, readWallet,
    walletChanged, setWalletChanged, logout, updateUser, setTheme, verifyWallet, sendTx, run };
}

function localTheme() {
  try {
    return localStorage.getItem("theme") ?? "light";
  } catch {
    return "light";
  }
}

const Ctx = createContext<ReturnType<typeof useAppState>>(null!);
export const useApp = () => useContext(Ctx);
export const AppProvider = ({ children }: { children: ReactNode }) => <Ctx.Provider value={useAppState()}>{children}</Ctx.Provider>;

/** Fetches an API path and refetches when the server signals a change. */
export function useData<T = any>(path: string | null, live = true) {
  const { syncTick } = useApp();
  const [state, setState] = useState<{ path?: string; data?: T; error?: string }>({});
  const [n, setN] = useState(0);
  const tick = live ? syncTick : 0;
  useEffect(() => {
    if (!path) return;
    let current = true;
    api<T>(path)
      .then((data) => current && setState({ path, data }))
      .catch((e) => current && setState({ path, error: e.message }));
    return () => {
      current = false;
    };
  }, [path, tick, n]);
  const fresh = state.path === path ? state : {};
  return { data: fresh.data, error: fresh.error, loading: !!path && !fresh.data && !fresh.error, reload: () => setN((x) => x + 1) };
}
