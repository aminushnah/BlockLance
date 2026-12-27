import { useEffect, useState } from "react";
import { formatEther } from "ethers";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Button, Card, ChainLink, Empty, Kpi } from "../components/ui";
import { useApp } from "../context/AppContext";
import { mask, when } from "../lib/format";
import { connectAccount, escrowWith, hasWallet, switchChain } from "../lib/wallet";

/** Payouts a wallet could not receive directly stay in the escrow contract until claimed. */
function UnclaimedPayouts() {
  const { config, wallet, sendTx } = useApp();
  const [amount, setAmount] = useState(0n);
  useEffect(() => {
    let current = true;
    setAmount(0n);
    if (config && wallet.address && wallet.chainId === config.chainId) {
      escrowWith(config.escrowAddress)
        .then((c) => c.pendingWithdrawals(wallet.address))
        .then((v) => current && setAmount(v))
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, [config, wallet]); // the wallet state is re-read after every confirmed transaction
  if (!amount) return null;
  return (
    <Card title="Unclaimed payouts">
      <p className="text-sm"><span className="num font-bold">{formatEther(amount)} ETH</span> could not be sent to your wallet automatically and is held for you in the escrow contract.</p>
      <Button className="mt-4" onClick={() => sendTx("withdraw", [])}>Claim payout</Button>
    </Card>
  );
}

export default function WalletPage() {
  const { user, config, wallet, readWallet, verifyWallet, run } = useApp();
  if (!hasWallet()) {
    return (
      <Empty title="Install MetaMask" hint="Blocklance uses MetaMask to sign escrow transactions. Install it, then reload this page."
        action={<a className="link" href="https://metamask.io/download/" target="_blank" rel="noreferrer">Get MetaMask</a>} />
    );
  }
  const rightChain = wallet.chainId === config?.chainId;
  const verified = !!user.walletAddress && wallet.address === user.walletAddress;

  return (
    <div className="space-y-4">
      {!rightChain && wallet.chainId && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-600 bg-amber-100 p-4 font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Wrong network (chain {wallet.chainId}). Escrow runs on chain {config?.chainId}.
          <Button onClick={() => config && run(() => switchChain(config.chainId))}>Switch to {config?.chainId === 11155111 ? "Sepolia" : "required network"}</Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Kpi label="Connected account" value={wallet.address ? mask(wallet.address) : "Not connected"} />
        <Kpi label="Chain ID" value={wallet.chainId ?? "—"} />
        <Kpi label="Live balance" value={wallet.balance ? `${Number(wallet.balance).toFixed(5)} ETH` : "—"} />
      </div>
      <UnclaimedPayouts />
      <Card title="Signature verification (EIP-4361)">
        <p className="flex items-center gap-2 font-bold">
          {verified ? <><ShieldCheck className="text-link" /> Verified</> : <><ShieldAlert className="text-link" /> {user.walletAddress ? "Linked wallet is not the connected account" : "Not verified"}</>}
        </p>
        {user.walletAddress && <p className="mt-2 text-sm">Linked: <ChainLink address={user.walletAddress} /> · signed <span className="num">{when(user.walletVerifiedAt)}</span></p>}
        <p className="mt-2 text-sm text-muted">Signing a message proves you control the wallet. It costs no gas. One wallet can be linked to only one account.</p>
        <div className="mt-4 flex gap-2">
          {!wallet.address && <Button variant="secondary" onClick={() => run(async () => { await connectAccount(); await readWallet(); })}>Connect MetaMask</Button>}
          <Button onClick={() => run(verifyWallet, "Wallet verified")}>{user.walletAddress ? "Sign to re-verify" : "Sign to link wallet"}</Button>
        </div>
      </Card>
    </div>
  );
}
