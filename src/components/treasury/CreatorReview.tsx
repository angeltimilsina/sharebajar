"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, Card, CardHeader, Notice } from "../ui/primitives";
import { api, can, type Me } from "./client";

interface P { id: string; slug: string; name: string; tagline: string; ownerAddress: string; status: string; links: Record<string, string>; compliance: { status: string }; verification: { level: string }; updatedAt: string }
interface Data { queue: P[]; recent: P[]; audit: { ok: boolean; entries: number; brokenAt: number | null } }

/** Platform reviewers: verification and compliance decisions for Creator Program projects, plus audit-chain integrity. */
export function CreatorReview({ me }: { me: Me }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ tone: "info" | "down"; text: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [juris, setJuris] = useState<Record<string, string>>({});
  const load = useCallback(() => api<Data>("/api/treasury/creator-review").then(setD).catch((e) => setMsg({ tone: "down", text: (e as Error).message })), []);
  useEffect(() => { void load(); }, [load]);
  const operator = can(me, "operator");

  async function decide(p: P, body: Record<string, unknown>) {
    setMsg(null);
    try { await api("/api/treasury/creator-review", { body: { project: p.id, note: notes[p.id], jurisdictions: (juris[p.id] ?? "").split(/[\s,]+/).filter(Boolean), ...body } }); setMsg({ tone: "info", text: `${p.name}: decision recorded.` }); await load(); }
    catch (e) { setMsg({ tone: "down", text: (e as Error).message }); }
  }

  return (
    <div className="space-y-4" data-testid="creator-review">
      {d && <Notice tone={d.audit.ok ? "info" : "down"} title="Creator audit chain">{d.audit.ok ? `Intact · ${d.audit.entries} entries.` : `Broken at entry #${d.audit.brokenAt}: the log was altered.`}</Notice>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card>
        <CardHeader title={`Review queue (${d?.queue.length ?? 0})`} sub="Verification confirms identity and project details. Compliance approval unlocks mainnet pools for the listed jurisdictions only; it requires a legal review outside this tool." />
        <div className="px-4 sm:px-5 pb-5 space-y-3">
          {!d ? <p className="text-sm text-muted">Loading…</p> : !d.queue.length ? <p className="text-sm text-muted">Nothing waiting.</p> : d.queue.map((p) => (
            <div key={p.id} className="rounded-xl border border-line p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2"><Link href={`/p/${p.slug}`} className="font-medium hover:underline">{p.name}</Link><span className="text-[12px] text-faint">{p.ownerAddress.slice(0, 10)}…</span><span className="flex-1" /><span className="text-[12px] text-muted">compliance: {p.compliance.status}</span></div>
              <p className="text-[13px] text-muted">{p.tagline}</p>
              <div className="flex flex-wrap gap-2 text-[12px]">{Object.entries(p.links).filter(([, v]) => v).map(([k, v]) => <a key={k} href={v} target="_blank" rel="noopener noreferrer" className="text-brand">{k}</a>)}</div>
              <input className="w-full h-9 rounded-lg bg-surface-2 px-2 text-[13px]" placeholder="Note to the creator (shown on rejection)" value={notes[p.id] ?? ""} onChange={(e) => setNotes({ ...notes, [p.id]: e.target.value })} aria-label="Review note" />
              {operator ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => decide(p, { verify: "approve", level: "basic" })}>Verify (basic)</Button>
                  <Button size="sm" variant="subtle" onClick={() => decide(p, { verify: "approve", level: "verified" })}>Verify (full)</Button>
                  <Button size="sm" variant="danger" onClick={() => decide(p, { verify: "reject" })}>Request changes</Button>
                  {p.compliance.status === "pending" && <>
                    <input className="h-8 w-40 rounded-lg bg-surface-2 px-2 text-[12.5px]" placeholder="Jurisdictions e.g. US, DE" value={juris[p.id] ?? ""} onChange={(e) => setJuris({ ...juris, [p.id]: e.target.value })} aria-label="Approved jurisdictions" />
                    <Button size="sm" variant="subtle" onClick={() => decide(p, { compliance: "approve" })}>Approve compliance</Button>
                    <Button size="sm" variant="subtle" onClick={() => decide(p, { compliance: "reject" })}>Reject compliance</Button>
                  </>}
                </div>
              ) : <p className="text-[12px] text-faint">Operators and above can decide.</p>}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
