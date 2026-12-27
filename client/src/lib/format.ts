import { formatEther, parseEther } from "ethers";

export const eth = (wei?: string | bigint | null) => `${formatEther(BigInt(wei ?? 0))} ETH`;
export const ethNum = (wei?: string | null) => Number(formatEther(BigInt(wei || 0)));
/** Wei as bigint, or null when the input is not a valid ETH amount. */
export const toWei = (value: string) => {
  try {
    return /^\d*\.?\d{0,18}$/.test(value) && value !== "" && value !== "." ? parseEther(value) : null;
  } catch {
    return null;
  }
};
export const mask = (s?: string | null) => (s ? `${s.slice(0, 6)}...${s.slice(-4)}` : "Not linked");
export const when = (d?: string | Date) => (d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");
export const day = (d?: string | Date) => (d ? new Date(d).toLocaleDateString([], { dateStyle: "medium" }) : "—");
