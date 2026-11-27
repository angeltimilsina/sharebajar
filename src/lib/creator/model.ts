import { poolNetwork } from "./networks";

/**
 * BAJAR Creator Program: shared types and validation (pure; browser + server).
 * Validation is the single source of truth for what a project, its
 * tokenomics and its community pools may contain.
 */

export type ProjectStatus = "draft" | "in_review" | "verified" | "rejected" | "launched";
export type ProjectRole = "owner" | "admin" | "moderator" | "member";
export type PoolKind = "development" | "liquidity" | "rewards" | "treasury" | "custom";
export type ProposalKind = "general" | "treasury_expenditure" | "milestone_approval" | "parameter";
export type VotingMode = "one_member_one_vote" | "contribution_weighted";
export type ComplianceStatus = "not_started" | "pending" | "approved" | "rejected";

export const CATEGORIES = ["defi", "gaming", "creator", "community", "infrastructure", "ai", "social", "nft", "other"] as const;
export const POOL_KINDS: { id: PoolKind; label: string; purpose: string }[] = [
  { id: "development", label: "Development Pool", purpose: "Finance project development" },
  { id: "liquidity", label: "Liquidity Pool", purpose: "Support decentralized trading of the project's token" },
  { id: "rewards", label: "Rewards Pool", purpose: "Distribute eligible community incentives" },
  { id: "treasury", label: "Treasury Pool", purpose: "Support long-term project operations" },
  { id: "custom", label: "Custom Pool", purpose: "A creator-defined community initiative" },
];

export interface Links { website?: string; twitter?: string; telegram?: string; discord?: string; github?: string; docs?: string }
export interface RoadmapItem { title: string; detail: string; target: string; status: "planned" | "in_progress" | "done" }
export interface Allocation { label: string; pct: number; cliffMonths: number; vestingMonths: number; wallet?: string }
export interface Tokenomics { symbol: string; totalSupply: string; chains: string[]; allocations: Allocation[] }
export interface Milestone { title: string; detail: string; bps: number; due: string }

export interface ProjectInput {
  name: string; tagline: string; description: string; category: string;
  links: Links; roadmap: RoadmapItem[]; tokenomics: Tokenomics;
}
export interface PoolInput {
  kind: PoolKind; name: string; objective: string; network: string; goal: string;
  signers: string[]; threshold: number; deadline: string; milestones: Milestone[];
  withdrawalConditions: string; risks: string; rights: string;
}

export class ValidationError extends Error { constructor(message: string) { super(message); this.name = "ValidationError"; } }

const t = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max) : "");
const url = (v: unknown) => {
  const s = t(v, 300);
  if (!s) return undefined;
  try { const u = new URL(s); if (u.protocol !== "https:") throw 0; return u.toString(); } catch { throw new ValidationError(`Links must be https:// URLs (${s.slice(0, 60)}).`); }
};
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ISH = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "project";
}

/** Validates a project; returns the cleaned value or throws ValidationError. */
export function validateProject(input: unknown): ProjectInput {
  const i = (input ?? {}) as Record<string, unknown>;
  const name = t(i.name, 64);
  if (name.length < 2) throw new ValidationError("Project name must be at least 2 characters.");
  const category = (CATEGORIES as readonly string[]).includes(String(i.category)) ? String(i.category) : "other";
  const l = (i.links ?? {}) as Record<string, unknown>;
  const links: Links = { website: url(l.website), twitter: url(l.twitter), telegram: url(l.telegram), discord: url(l.discord), github: url(l.github), docs: url(l.docs) };
  const roadmap: RoadmapItem[] = (Array.isArray(i.roadmap) ? i.roadmap : []).slice(0, 20).map((r) => {
    const x = (r ?? {}) as Record<string, unknown>;
    const title = t(x.title, 80);
    if (!title) throw new ValidationError("Every roadmap item needs a title.");
    const status = (["planned", "in_progress", "done"] as const).find((s) => s === x.status) ?? "planned";
    return { title, detail: t(x.detail, 400), target: t(x.target, 40), status };
  });
  return { name, tagline: t(i.tagline, 140), description: t(i.description, 6000), category, links, roadmap, tokenomics: validateTokenomics(i.tokenomics) };
}

/**
 * Tokenomics: allocations must total exactly 100%; vesting is described per
 * allocation (cliff + linear months). This is a disclosure, enforced on-chain
 * only by the contracts that implement it.
 */
export function validateTokenomics(input: unknown): Tokenomics {
  const i = (input ?? {}) as Record<string, unknown>;
  const symbol = t(i.symbol, 16).toUpperCase();
  const totalSupply = t(i.totalSupply, 40).replace(/[,_\s]/g, "");
  const chains = (Array.isArray(i.chains) ? i.chains : []).map((c) => t(c, 20)).filter((c) => ["solana", "ethereum", "base", "bsc"].includes(c));
  const allocations: Allocation[] = (Array.isArray(i.allocations) ? i.allocations : []).slice(0, 16).map((a) => {
    const x = (a ?? {}) as Record<string, unknown>;
    const pct = Math.round(Number(x.pct) * 100) / 100;
    const label = t(x.label, 48);
    const cliff = Math.trunc(Number(x.cliffMonths ?? 0)), vest = Math.trunc(Number(x.vestingMonths ?? 0));
    if (!label) throw new ValidationError("Every allocation needs a label.");
    if (!(pct > 0 && pct <= 100)) throw new ValidationError(`Allocation "${label}" must be between 0 and 100%.`);
    if (!(cliff >= 0 && cliff <= 120 && vest >= 0 && vest <= 240)) throw new ValidationError(`Allocation "${label}": cliff 0–120 and vesting 0–240 months.`);
    const wallet = t(x.wallet, 64) || undefined;
    if (wallet && !EVM.test(wallet) && !SOLANA_ISH.test(wallet)) throw new ValidationError(`Allocation "${label}": wallet isn't a valid address.`);
    return { label, pct, cliffMonths: cliff, vestingMonths: vest, ...(wallet ? { wallet } : {}) };
  });
  if (!symbol && !allocations.length && !totalSupply) return { symbol: "", totalSupply: "", chains: [], allocations: [] }; // not configured yet
  if (!/^[A-Z0-9]{1,16}$/.test(symbol)) throw new ValidationError("Token symbol: 1–16 letters or digits.");
  if (!/^[1-9][0-9]{0,29}$/.test(totalSupply)) throw new ValidationError("Total supply must be a whole number.");
  const sum = Math.round(allocations.reduce((s, a) => s + a.pct, 0) * 100) / 100;
  if (allocations.length && sum !== 100) throw new ValidationError(`Allocations must total 100% (now ${sum}%).`);
  return { symbol, totalSupply, chains, allocations };
}

/** Months-from-launch unlock schedule for one allocation (cliff, then linear). Pure, for charts and disclosures. */
export function unlockSchedule(a: Allocation, months = 48): number[] {
  return Array.from({ length: months + 1 }, (_, m) => {
    if (m < a.cliffMonths) return 0;
    if (a.vestingMonths === 0) return 100;
    return Math.min(100, ((m - a.cliffMonths) / a.vestingMonths) * 100);
  });
}

/** Validates a community pool definition (before it's deployed). */
export function validatePool(input: unknown, opts: { beneficiary: string; now?: number }): PoolInput & { goalUnits: bigint; deadlineMs: number } {
  const i = (input ?? {}) as Record<string, unknown>;
  const kind = (["development", "liquidity", "rewards", "treasury", "custom"] as const).find((k) => k === i.kind);
  if (!kind) throw new ValidationError("Choose a pool type.");
  const name = t(i.name, 64), objective = t(i.objective, 1000);
  if (name.length < 2) throw new ValidationError("Pool name must be at least 2 characters.");
  if (objective.length < 20) throw new ValidationError("Describe the funding objective (at least 20 characters).");
  const net = poolNetwork(String(i.network));
  if (!net) throw new ValidationError("Choose a supported network.");
  const goal = t(i.goal, 20);
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(goal) || Number(goal) <= 0) throw new ValidationError("Goal must be a positive USDC amount.");
  const [w, f = ""] = goal.split(".");
  const goalUnits = BigInt(w) * 10n ** BigInt(net.stable.decimals) + BigInt((f + "000000").slice(0, net.stable.decimals));
  const signers = [...new Set((Array.isArray(i.signers) ? i.signers : []).map((s) => t(s, 42).toLowerCase()))].filter(Boolean);
  if (!signers.length || signers.length > 15) throw new ValidationError("Add 1–15 signer wallets.");
  for (const s of signers) if (!EVM.test(s)) throw new ValidationError(`Signer ${s.slice(0, 12)}… isn't a valid EVM address.`);
  if (!EVM.test(opts.beneficiary)) throw new ValidationError("The pool's beneficiary must be an EVM wallet: sign in with an EVM wallet to create EVM pools.");
  if (signers.includes(opts.beneficiary.toLowerCase())) throw new ValidationError("The creator (beneficiary) can't be a signer: signers approve releases independently.");
  const threshold = Math.trunc(Number(i.threshold));
  if (!(threshold >= 1 && threshold <= signers.length)) throw new ValidationError(`Approvals needed must be between 1 and ${signers.length}.`);
  if (net.environment === "mainnet" && (signers.length < 2 || threshold < 2)) throw new ValidationError("Mainnet pools need at least 2 signers and 2 approvals.");
  const deadlineMs = Date.parse(t(i.deadline, 40));
  const now = opts.now ?? Date.now();
  if (!Number.isFinite(deadlineMs) || deadlineMs < now + 86400_000 || deadlineMs > now + 366 * 86400_000) throw new ValidationError("Deadline must be between 1 day and 1 year from now.");
  const milestones: Milestone[] = (Array.isArray(i.milestones) ? i.milestones : []).slice(0, 20).map((m) => {
    const x = (m ?? {}) as Record<string, unknown>;
    const title = t(x.title, 80);
    const bps = Math.round(Number(x.pct) * 100);
    if (!title) throw new ValidationError("Every milestone needs a title.");
    if (!(bps > 0 && bps <= 10000)) throw new ValidationError(`Milestone "${title}" must release between 0 and 100%.`);
    return { title, detail: t(x.detail, 500), bps, due: t(x.due, 40) };
  });
  if (!milestones.length) throw new ValidationError("Add at least one milestone.");
  const total = milestones.reduce((s, m) => s + m.bps, 0);
  if (total !== 10000) throw new ValidationError(`Milestones must release 100% in total (now ${total / 100}%).`);
  const withdrawalConditions = t(i.withdrawalConditions, 2000), risks = t(i.risks, 3000), rights = t(i.rights, 3000);
  if (risks.length < 40) throw new ValidationError("Describe the relevant risks for contributors (at least 40 characters).");
  if (rights.length < 20) throw new ValidationError("Describe contributors' rights (at least 20 characters).");
  return { kind, name, objective, network: net.id, goal, signers, threshold, deadline: new Date(deadlineMs).toISOString(), milestones, withdrawalConditions, risks, rights, goalUnits, deadlineMs };
}

/** The refund and withdrawal rules the contract enforces, in plain words (always shown with a pool). */
export function contractRules(p: { threshold: number; signers: string[]; goal: string; deadline: string }) {
  return [
    `Funds are held by the pool's smart contract, not by BAJAR or the creator.`,
    `The creator receives funds only one milestone at a time, after ${p.threshold} of ${p.signers.length} independent signer${p.signers.length === 1 ? "" : "s"} approve it on-chain.`,
    `Contributions stop when the goal (${p.goal} USDC) is reached.`,
    `If the goal isn't reached by ${new Date(p.deadline).toUTCString()}, every contributor can reclaim their full contribution.`,
    `If the signers cancel the pool, contributors can reclaim a pro-rata share of everything not yet released.`,
    `Contributions are not investments: they carry no promise of profit, return or token allocation unless separately and lawfully offered.`,
  ];
}

export const CONTRIBUTION_NOTICE =
  "Contributions support a project's stated purpose. They are not investments, carry no promise of returns, and may be lost if the project fails after funds are released.";
