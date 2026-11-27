import "server-only";
import { createPublicClient, decodeEventLog, encodeDeployData, getAddress, http, type Hex, type PublicClient } from "viem";
import { q, newId } from "@/lib/treasury/db";
import type { Session } from "@/lib/server/auth";
import artifact from "./artifacts/CommunityPool.json";
import { poolNetwork, type PoolNetwork } from "./networks";
import { validatePool, ValidationError, type Milestone, type PoolKind } from "./model";
import { audit } from "./audit";
import { CreatorError, norm, requireProjectRole, type Project } from "./store";

export const POOL_ABI = artifact.abi;
export const POOL_BYTECODE = artifact.bytecode as Hex;

export interface Pool {
  id: string; projectId: string; kind: PoolKind; name: string; objective: string; network: string; environment: "testnet" | "mainnet";
  goalUnits: string; goal: string; token: string; beneficiary: string; signers: string[]; threshold: number; deadline: string;
  milestones: Milestone[]; withdrawalConditions: string; risks: string; rights: string;
  contract: string | null; deployTx: string | null; status: string; createdBy: string; createdAt: string;
}
interface Row {
  id: string; project_id: string; kind: PoolKind; name: string; objective: string; network: string; goal_units: string; token_address: string; beneficiary: string;
  signers: string; threshold: number; deadline: string | Date; milestones: string; withdrawal_conditions: string; risks: string; rights: string;
  contract_address: string | null; deploy_tx: string | null; deploy_block: string | number | null; synced_block: string | number | null; status: string; created_by: string; created_at: string | Date;
}
const units = (u: string, d = 6) => { const s = u.padStart(d + 1, "0"); return `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/\.?0+$/, ""); };
const toPool = (r: Row): Pool => {
  const net = poolNetwork(r.network);
  return {
    id: r.id, projectId: r.project_id, kind: r.kind, name: r.name, objective: r.objective, network: r.network, environment: net?.environment ?? "testnet",
    goalUnits: r.goal_units, goal: units(r.goal_units, net?.stable.decimals), token: r.token_address, beneficiary: r.beneficiary, signers: JSON.parse(r.signers), threshold: r.threshold,
    deadline: new Date(r.deadline).toISOString(), milestones: JSON.parse(r.milestones), withdrawalConditions: r.withdrawal_conditions, risks: r.risks, rights: r.rights,
    contract: r.contract_address, deployTx: r.deploy_tx, status: r.status, createdBy: r.created_by, createdAt: new Date(r.created_at).toISOString(),
  };
};

/** Mainnet pools stay disabled until the platform switch AND the project's compliance review allow them. */
export function mainnetAllowed(project: Project): { ok: boolean; reason?: string } {
  if (process.env.CREATOR_MAINNET_POOLS !== "1") return { ok: false, reason: "Mainnet community pools are disabled on this deployment until the platform's compliance requirements are met. Use the testnet." };
  if (project.compliance.status !== "approved") return { ok: false, reason: "This project needs an approved compliance review before opening a mainnet pool." };
  if (project.status !== "verified" && project.status !== "launched") return { ok: false, reason: "This project must be verified before opening a mainnet pool." };
  return { ok: true };
}

export async function createPool(project: Project, session: Session, input: unknown): Promise<Pool> {
  const { address } = await requireProjectRole(project, session, "admin");
  const v = validatePool(input, { beneficiary: project.ownerAddress });
  const net = poolNetwork(v.network)!;
  if (net.environment === "mainnet") { const g = mainnetAllowed(project); if (!g.ok) throw new CreatorError(403, g.reason!); }
  const count = await q<{ n: string | number }>("select count(*) as n from community_pools where project_id=$1", [project.id]);
  if (Number(count[0]?.n ?? 0) >= 10) throw new CreatorError(429, "A project can have up to 10 pools.");
  const id = newId("pool");
  await q(`insert into community_pools (id, project_id, kind, name, objective, network, goal_units, token_address, beneficiary, signers, threshold, deadline, milestones, withdrawal_conditions, risks, rights, created_by)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
    [id, project.id, v.kind, v.name, v.objective, net.id, v.goalUnits.toString(), net.stable.address.toLowerCase(), project.ownerAddress.toLowerCase(), JSON.stringify(v.signers), v.threshold, v.deadline,
      JSON.stringify(v.milestones), v.withdrawalConditions, v.risks, v.rights, address]);
  await audit(address, "pool.create", "project", project.id, { pool: id, kind: v.kind, network: net.id, goal: v.goal });
  return (await getPool(id))!;
}

export async function getPool(id: string): Promise<Pool | null> {
  const r = (await q<Row>("select * from community_pools where id=$1", [id]))[0];
  return r ? toPool(r) : null;
}

export async function listPools(opts: { projectId?: string; kind?: string; network?: string; limit?: number } = {}) {
  const where: string[] = [], args: unknown[] = [];
  if (opts.projectId) { args.push(opts.projectId); where.push(`p.project_id=$${args.length}`); }
  else where.push("p.contract_address is not null"); // the public explorer lists deployed pools only
  if (opts.kind) { args.push(opts.kind); where.push(`p.kind=$${args.length}`); }
  if (opts.network) { args.push(opts.network); where.push(`p.network=$${args.length}`); }
  args.push(Math.min(100, opts.limit ?? 50));
  const rows = await q<Row & { project_slug: string; project_name: string; project_status: string; raised: string | null; participants: string | number }>(
    `select p.*, c.slug as project_slug, c.name as project_name, c.status as project_status,
       (select coalesce(sum(case when e.kind='Contributed' then e.amount_units::numeric else 0 end),0)::text from pool_events e where e.pool_id=p.id) as raised,
       (select count(distinct e.address) from pool_events e where e.pool_id=p.id and e.kind='Contributed') as participants
     from community_pools p join creator_projects c on c.id=p.project_id ${where.length ? "where " + where.join(" and ") : ""} order by p.created_at desc limit $${args.length}`, args);
  return rows.map((r) => ({ ...toPool(r), project: { slug: r.project_slug, name: r.project_name, status: r.project_status }, indexed: { raisedUnits: (r.raised ?? "0").split(".")[0], participants: Number(r.participants) } }));
}

// ── Chain access ──────────────────────────────────────────────────────────

const clients = new Map<string, PublicClient>();
export function chainClient(net: PoolNetwork): PublicClient {
  const url = process.env[`RPC_URL_${net.id.toUpperCase().replace(/-/g, "_")}`] || net.rpc;
  let c = clients.get(url);
  // cacheTime 0: the indexer must see the newest block, not a 4-second-old cached one.
  if (!c) { c = createPublicClient({ transport: http(url, { timeout: 12_000, retryCount: 1 }), cacheTime: 0 }) as PublicClient; clients.set(url, c); }
  return c;
}

/** The exact creation calldata for this pool's terms: a deployment is accepted only if it matches byte for byte. */
export function expectedDeployData(pool: Pool): Hex {
  return encodeDeployData({
    abi: POOL_ABI, bytecode: POOL_BYTECODE,
    args: [getAddress(pool.token), getAddress(pool.beneficiary), pool.signers.map((s) => getAddress(s)), BigInt(pool.threshold), BigInt(pool.goalUnits), BigInt(Math.floor(Date.parse(pool.deadline) / 1000)), pool.milestones.map((m) => m.bps)],
  });
}

/** Verifies a deployment transaction on-chain and links the contract to the pool. */
export async function confirmDeployment(project: Project, pool: Pool, session: Session, txHash: string): Promise<Pool> {
  const { address } = await requireProjectRole(project, session, "admin");
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new ValidationError("Not a transaction hash.");
  if (pool.contract) throw new CreatorError(409, "This pool is already deployed.");
  const net = poolNetwork(pool.network)!;
  if (net.environment === "mainnet") { const g = mainnetAllowed(project); if (!g.ok) throw new CreatorError(403, g.reason!); }
  const c = chainClient(net);
  const [tx, rc] = await Promise.all([c.getTransaction({ hash: txHash as Hex }), c.getTransactionReceipt({ hash: txHash as Hex })]).catch(() => [null, null] as const);
  if (!tx || !rc) throw new CreatorError(404, "Transaction not found on this network yet. Try again in a few seconds.");
  if (rc.status !== "success") throw new CreatorError(400, "The deployment transaction failed on-chain.");
  if (!rc.contractAddress) throw new CreatorError(400, "This transaction didn't create a contract.");
  if (tx.input.toLowerCase() !== expectedDeployData(pool).toLowerCase()) throw new CreatorError(400, "The deployed contract's code or terms don't match this pool's published terms.");
  const contract = rc.contractAddress.toLowerCase();
  const taken = await q("select 1 from community_pools where contract_address=$1", [contract]);
  if (taken.length) throw new CreatorError(409, "This contract is already linked to another pool.");
  await q("update community_pools set contract_address=$2, deploy_tx=$3, deploy_block=$4, synced_block=$5, status='deployed' where id=$1 and contract_address is null",
    [pool.id, contract, txHash.toLowerCase(), Number(rc.blockNumber), Number(rc.blockNumber) - 1]);
  await audit(address, "pool.deploy", "project", project.id, { pool: pool.id, contract, tx: txHash, network: net.id, deployer: tx.from.toLowerCase() });
  return (await getPool(pool.id))!;
}

export interface PoolChainState {
  state: "funding" | "funded" | "failed" | "cancelled" | "completed";
  totalRaisedUnits: string; totalReleasedUnits: string; contributors: number; nextMilestone: number; refundBaseUnits: string; balanceUnits: string; readAt: string;
}
const STATES = ["funding", "funded", "failed", "cancelled", "completed"] as const;

/** Live state read from the contract (never from the database). */
export async function readChainState(pool: Pool): Promise<PoolChainState> {
  if (!pool.contract) throw new CreatorError(409, "Pool isn't deployed yet.");
  const net = poolNetwork(pool.network)!;
  const c = chainClient(net);
  const addr = pool.contract as Hex;
  const rd = (functionName: string) => c.readContract({ address: addr, abi: POOL_ABI, functionName }) as Promise<bigint | number | boolean>;
  const [state, raised, released, count, next, base] = await Promise.all([rd("state"), rd("totalRaised"), rd("totalReleased"), rd("contributorCount"), rd("nextMilestone"), rd("refundBase")]);
  const bal = await c.readContract({ address: net.stable.address, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "balanceOf", args: [addr] }) as bigint;
  return { state: STATES[Number(state)] ?? "funding", totalRaisedUnits: String(raised), totalReleasedUnits: String(released), contributors: Number(count), nextMilestone: Number(next), refundBaseUnits: String(base), balanceUnits: bal.toString(), readAt: new Date().toISOString() };
}

/**
 * Indexes the pool contract's events (contributions, approvals, releases,
 * cancellation, refunds) into pool_events. Idempotent; resumes from the last
 * synced block, in bounded chunks.
 */
export async function syncPoolEvents(pool: Pool, opts: { chunk?: number; maxChunks?: number } = {}): Promise<{ added: number; toBlock: number }> {
  if (!pool.contract) return { added: 0, toBlock: 0 };
  const row = (await q<{ synced_block: string | number | null; deploy_block: string | number | null }>("select synced_block, deploy_block from community_pools where id=$1", [pool.id]))[0];
  const net = poolNetwork(pool.network)!;
  const c = chainClient(net);
  const latest = Number(await c.getBlockNumber());
  const chunk = opts.chunk ?? 2000;
  let from = Number(row?.synced_block ?? row?.deploy_block ?? latest) + 1;
  let added = 0;
  for (let i = 0; i < (opts.maxChunks ?? 10) && from <= latest; i++) {
    const to = Math.min(latest, from + chunk - 1);
    const logs = await c.getLogs({ address: pool.contract as Hex, fromBlock: BigInt(from), toBlock: BigInt(to) });
    const times = new Map<bigint, string>();
    for (const log of logs) {
      let ev: { eventName: string; args: Record<string, unknown> };
      try { ev = decodeEventLog({ abi: POOL_ABI, data: log.data, topics: log.topics }) as never; } catch { continue; }
      if (!times.has(log.blockNumber!)) times.set(log.blockNumber!, new Date(Number((await c.getBlock({ blockNumber: log.blockNumber! })).timestamp) * 1000).toISOString());
      const a = ev.args;
      const who = (a.contributor ?? a.signer ?? a.beneficiary ?? null) as string | null;
      const amount = (a.amount ?? a.refundBase ?? null) as bigint | null;
      const milestone = a.milestone !== undefined ? Number(a.milestone) : null;
      const r = await q(`insert into pool_events (pool_id, tx_hash, log_index, block, kind, address, amount_units, milestone, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing returning 1`,
        [pool.id, log.transactionHash!.toLowerCase(), log.logIndex!, Number(log.blockNumber), ev.eventName, who?.toLowerCase() ?? null, amount?.toString() ?? null, milestone, times.get(log.blockNumber!)]);
      added += r.length;
    }
    await q("update community_pools set synced_block=$2 where id=$1", [pool.id, to]);
    from = to + 1;
  }
  return { added, toBlock: from - 1 };
}

export async function poolEvents(poolId: string, limit = 200) {
  const rows = await q<{ tx_hash: string; log_index: number; block: string | number; kind: string; address: string | null; amount_units: string | null; milestone: number | null; at: string | Date | null }>(
    "select * from pool_events where pool_id=$1 order by block desc, log_index desc limit $2", [poolId, limit]);
  return rows.map((r) => ({ tx: r.tx_hash, logIndex: r.log_index, block: Number(r.block), kind: r.kind, address: r.address, amountUnits: r.amount_units, milestone: r.milestone, at: r.at ? new Date(r.at).toISOString() : null }));
}

/** Net contribution of one wallet to one pool, from indexed events (for contribution-weighted votes). */
export async function contributionOf(poolId: string, address: string): Promise<bigint> {
  const rows = await q<{ kind: string; amount_units: string | null }>("select kind, amount_units from pool_events where pool_id=$1 and address=$2 and kind in ('Contributed','Refunded')", [poolId, address.toLowerCase()]);
  return rows.reduce((t, r) => t + (r.kind === "Contributed" ? 1n : -1n) * BigInt(r.amount_units ?? "0"), 0n);
}

export const poolAuditActor = (s: Session) => norm(s);
