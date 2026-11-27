import "server-only";
import { createHash } from "node:crypto";
import { q } from "@/lib/treasury/db";
import { canonical } from "@/lib/treasury/crypto";

/**
 * Tamper-evident audit log for the Creator Program. Each entry's hash covers
 * the previous hash, so editing or deleting any past row breaks verification.
 * Public entries (project actions) are readable on project pages.
 */
const GENESIS = "0".repeat(64);
const g = globalThis as unknown as { __sbAuditChain?: Promise<unknown> };

export function entryHash(prev: string, e: { at: string; actor: string; action: string; entity: string; entityId: string; payload: string }) {
  return createHash("sha256").update(`${prev}\n${canonical(e)}`).digest("hex");
}

/** Appends an entry (serialized per instance so the chain doesn't fork under concurrency). */
export function audit(actor: string, action: string, entity: string, entityId: string, payload: unknown = {}): Promise<void> {
  const run = async () => {
    const prev = (await q<{ hash: string }>("select hash from creator_audit order by seq desc limit 1"))[0]?.hash ?? GENESIS;
    const at = new Date().toISOString();
    const body = canonical(payload ?? {});
    const hash = entryHash(prev, { at, actor, action, entity, entityId, payload: body });
    await q("insert into creator_audit (at, actor, action, entity, entity_id, payload, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8)", [at, actor, action, entity, entityId, body, prev, hash]);
  };
  const p = (g.__sbAuditChain ?? Promise.resolve()).then(run, run);
  g.__sbAuditChain = p.catch(() => {});
  return p;
}

/** Verifies the whole chain; returns the first broken sequence number, or null. */
export async function verifyAudit(): Promise<{ ok: boolean; entries: number; brokenAt: number | null }> {
  const rows = await q<{ seq: string | number; at: string | Date; actor: string; action: string; entity: string; entity_id: string; payload: string; prev_hash: string; hash: string }>("select * from creator_audit order by seq asc");
  let prev = GENESIS;
  for (const r of rows) {
    const at = new Date(r.at).toISOString();
    const expect = entryHash(prev, { at, actor: r.actor, action: r.action, entity: r.entity, entityId: r.entity_id, payload: r.payload });
    if (r.prev_hash !== prev || r.hash !== expect) return { ok: false, entries: rows.length, brokenAt: Number(r.seq) };
    prev = r.hash;
  }
  return { ok: true, entries: rows.length, brokenAt: null };
}

export async function auditFor(entity: string, entityId: string, limit = 50) {
  const rows = await q<{ seq: string | number; at: string | Date; actor: string; action: string; payload: string; hash: string }>(
    "select seq, at, actor, action, payload, hash from creator_audit where entity=$1 and entity_id=$2 order by seq desc limit $3", [entity, entityId, limit]);
  return rows.map((r) => ({ seq: Number(r.seq), at: new Date(r.at).toISOString(), actor: r.actor, action: r.action, payload: JSON.parse(r.payload), hash: r.hash }));
}
