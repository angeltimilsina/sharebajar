"use client";
import { encodeFunctionData, type Hex } from "viem";
import artifact from "./artifacts/CommunityPool.json";
import type { Eip1193 } from "@/lib/wallet/evm";
import { ensureChain, isUserRejection, waitReceipt, walletErrorMessage } from "@/lib/launch/evmToken";
import type { PoolNetwork } from "./networks";

/** Browser helpers for the Creator Program: API calls and wallet transactions (always signed by the user's wallet). */
export async function api<T = Record<string, unknown>>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(path, { method: init?.method ?? "GET", headers: init?.body ? { "content-type": "application/json" } : undefined, body: init?.body ? JSON.stringify(init.body) : undefined, cache: "no-store" });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((b as { error?: string }).error ?? `Request failed (${r.status})`);
  return b as T;
}

export function fmtUnits(units: string | bigint | null | undefined, decimals = 6, maxFrac = 2): string {
  if (units === null || units === undefined) return "—";
  const v = BigInt(units);
  const neg = v < 0n, a = neg ? -v : v;
  const whole = a / 10n ** BigInt(decimals), frac = a % 10n ** BigInt(decimals);
  const f = frac.toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${f ? `.${f}` : ""}`;
}
export const pctOf = (part: string | bigint, total: string | bigint) => (BigInt(total) === 0n ? 0 : Number((BigInt(part) * 10000n) / BigInt(total)) / 100);
export const toUnits = (amount: string, decimals = 6): bigint => {
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(amount.trim())) throw new Error("Enter a valid amount.");
  const [w, f = ""] = amount.trim().split(".");
  return BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + "000000").slice(0, decimals));
};

const ERC20 = [
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
] as const;
const POOL = artifact.abi;

/** Sends one transaction from the user's wallet on the pool's network and waits for it to confirm. */
async function sendTx(p: Eip1193, net: PoolNetwork, from: string, tx: { to?: string; data: Hex }, label: string): Promise<{ hash: string; contractAddress: string | null }> {
  await ensureChain(p, net.chainId);
  let hash: string;
  try {
    hash = (await p.request({ method: "eth_sendTransaction", params: [{ from, ...(tx.to ? { to: tx.to } : {}), data: tx.data }] })) as string;
  } catch (e) {
    if (isUserRejection(e)) throw new Error(`You declined the ${label} in your wallet. Nothing was sent.`);
    throw new Error(`${label} failed: ${walletErrorMessage(e).slice(0, 200)}`);
  }
  const rc = await waitReceipt(p, hash);
  if (rc.status !== "0x1") throw new Error(`The ${label} failed on-chain (transaction ${hash.slice(0, 10)}…). No funds moved.`);
  return { hash, contractAddress: rc.contractAddress };
}

export const deployPool = (p: Eip1193, net: PoolNetwork, from: string, data: Hex) => sendTx(p, net, from, { data }, "pool deployment");

async function call<T>(p: Eip1193, to: string, data: Hex, decode: (hex: string) => T): Promise<T> {
  return decode((await p.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as string);
}

/** Approve (only if needed) then contribute: two wallet confirmations, each shown in the wallet before signing. */
export async function contribute(p: Eip1193, net: PoolNetwork, from: string, pool: string, amount: bigint, onStep?: (s: string) => void) {
  await ensureChain(p, net.chainId);
  const balance = await call(p, net.stable.address, encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [from as Hex] }), BigInt);
  if (balance < amount) throw new Error(`Your wallet has ${fmtUnits(balance, net.stable.decimals)} ${net.stable.symbol} on ${net.name}; you need ${fmtUnits(amount, net.stable.decimals)}.`);
  const allowance = await call(p, net.stable.address, encodeFunctionData({ abi: ERC20, functionName: "allowance", args: [from as Hex, pool as Hex] }), BigInt);
  if (allowance < amount) {
    onStep?.(`Approve ${fmtUnits(amount, net.stable.decimals)} ${net.stable.symbol} for the pool contract…`);
    await sendTx(p, net, from, { to: net.stable.address, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [pool as Hex, amount] }) }, "approval");
  }
  onStep?.("Confirm the contribution…");
  return sendTx(p, net, from, { to: pool, data: encodeFunctionData({ abi: POOL, functionName: "contribute", args: [amount] }) }, "contribution");
}

export const approveRelease = (p: Eip1193, net: PoolNetwork, from: string, pool: string, milestone: number) =>
  sendTx(p, net, from, { to: pool, data: encodeFunctionData({ abi: POOL, functionName: "approveRelease", args: [BigInt(milestone)] }) }, "milestone approval");
export const approveCancel = (p: Eip1193, net: PoolNetwork, from: string, pool: string) =>
  sendTx(p, net, from, { to: pool, data: encodeFunctionData({ abi: POOL, functionName: "approveCancel", args: [] }) }, "cancellation approval");
export const refund = (p: Eip1193, net: PoolNetwork, from: string, pool: string) =>
  sendTx(p, net, from, { to: pool, data: encodeFunctionData({ abi: POOL, functionName: "refund", args: [] }) }, "refund");

/** What `who` could reclaim right now, read from the contract. */
export const refundableOf = (p: Eip1193, pool: string, who: string) =>
  call(p, pool, encodeFunctionData({ abi: POOL, functionName: "refundableOf", args: [who as Hex] }), BigInt);
