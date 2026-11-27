"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { api, fmtUnits, pctOf } from "@/lib/creator/client";
import { POOL_KINDS } from "@/lib/creator/model";
import { EnvBadge, NotInvestment, Progress } from "./shared";

interface Row { id: string; kind: string; name: string; objective: string; environment: "testnet" | "mainnet"; goal: string; goalUnits: string; deadline: string; threshold: number; signers: string[]; project: { slug: string; name: string; status: string }; indexed: { raisedUnits: string; participants: number } }

/** Public explorer of deployed community pools (figures from indexed on-chain events). */
export function PoolsExplorer() {
  const [kind, setKind] = useState<string>("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setRows(null); api<{ pools: Row[] }>(`/api/creator/pools${kind ? `?kind=${kind}` : ""}`).then((b) => setRows(b.pools)).catch((e) => setErr((e as Error).message)); }, [kind]);
  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24" data-testid="pools-explorer">
      <header className="pt-2">
        <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-brand">Community Pools</p>
        <h1 className="mt-1 text-[32px] sm:text-[40px] font-semibold tracking-tight leading-[1.08]">Back projects transparently</h1>
        <p className="mt-2 text-[15px] text-muted max-w-2xl">Every pool is its own escrow contract: funds release one milestone at a time with independent signer approvals, and contributors can reclaim funds if the goal isn&apos;t met or the pool is cancelled.</p>
      </header>
      <NotInvestment />
      <div className="flex gap-1.5 overflow-x-auto scroll-thin" role="tablist" aria-label="Pool type">
        {[{ id: "", label: "All" }, ...POOL_KINDS.map((k) => ({ id: k.id, label: k.label.replace(" Pool", "") }))].map((k) => (
          <button key={k.id || "all"} role="tab" aria-selected={kind === k.id} onClick={() => setKind(k.id)} className={clsx("shrink-0 h-9 px-3.5 rounded-full text-[13.5px] font-medium", kind === k.id ? "bg-brand-fill text-brand-ink" : "bg-surface-2 text-muted hover:text-fg")}>{k.label}</button>
        ))}
      </div>
      {err ? <p className="text-sm text-down">{err}</p> : rows === null ? <p className="text-sm text-muted">Loading…</p> : !rows.length ? (
        <div className="rounded-[22px] bg-surface border border-line p-8 text-center text-muted" data-testid="pools-empty">No deployed pools yet. <Link href="/create" className="text-brand">Start a project</Link> to open one.</div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map((p) => (
          <li key={p.id}><Link href={`/pools/${p.id}`} className="block h-full rounded-[22px] bg-surface border border-line p-4 hover:bg-surface-2" data-testid="pool-card">
            <div className="flex items-center gap-2 text-[12px] text-faint"><span className="capitalize">{p.kind}</span><span className="flex-1" /><EnvBadge environment={p.environment} /></div>
            <div className="mt-1 text-[16px] font-semibold">{p.name}</div>
            <div className="text-[12.5px] text-muted">{p.project.name}</div>
            <p className="mt-2 text-[13px] text-muted line-clamp-2">{p.objective}</p>
            <div className="mt-3"><Progress value={pctOf(p.indexed.raisedUnits, p.goalUnits)} label={`${p.name} funding progress`} /></div>
            <div className="mt-1.5 flex justify-between text-[12.5px] num"><span>{fmtUnits(p.indexed.raisedUnits)} / {p.goal} USDC</span><span className="text-faint">{p.indexed.participants} contributors</span></div>
          </Link></li>
        ))}</ul>
      )}
    </div>
  );
}
