import { BrowserProvider, Contract, toBeHex } from "ethers";

declare global {
  interface Window {
    ethereum?: any;
  }
}

export const escrowAbi = [
  "function lockFunds(bytes32,address,uint256[]) payable returns (uint256)",
  "function deliverMilestone(uint256,uint256)",
  "function requestRevision(uint256,uint256)",
  "function approveMilestone(uint256,uint256)",
  "function raiseDispute(uint256)",
  "function castVote(uint256,uint8)",
  "function settleExpired(uint256)",
  "function setArbiterAvailability(bool)",
  "function withdraw()",
  "function pendingWithdrawals(address) view returns (uint256)",
  "error BadInput()",
  "error NotAllowed()",
  "error WrongState()",
];

export const hasWallet = () => !!window.ethereum;
export const provider = () => new BrowserProvider(window.ethereum);

export async function connectAccount() {
  if (!hasWallet()) throw new Error("Install MetaMask to continue");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  return (await provider().getSigner()).address;
}

export async function switchChain(chainId: number) {
  await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: toBeHex(chainId) }] });
}

export const escrowWith = async (address: string) => new Contract(address, escrowAbi, await provider().getSigner());

export function walletError(e: any): string {
  const code = e?.code ?? e?.error?.code ?? e?.info?.error?.code;
  if (code === 4001 || code === "ACTION_REJECTED") return "You rejected the request in MetaMask (4001).";
  if (code === "INSUFFICIENT_FUNDS" || /insufficient funds/i.test(e?.message)) return "Not enough ETH for the amount plus gas.";
  if (code === "CALL_EXCEPTION") {
    return `The contract would reject this transaction${e.revert?.name ? ` (${e.revert.name})` : ""}. Gas estimation failed, so nothing was sent.`;
  }
  if (code === -32002) return "MetaMask already has a request open. Check the extension.";
  return e?.shortMessage || e?.message || "Wallet request failed";
}
