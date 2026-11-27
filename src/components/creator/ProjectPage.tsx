"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Users } from "lucide-react";
import { useWallet } from "../wallet/WalletProvider";
import { Button, Notice } from "../ui/primitives";
import { api } from "@/lib/creator/client";
import type { Project } from "@/lib/creator/store";
import { AllocationChart, EnvBadge, Section, StatusBadge } from "./shared";
import type { PoolRow } from "./CreatorDashboard";

interface Data {
  project: Project; role: string | null; members: { address: string; role: string }[]; pools: PoolRow[];
  announcements: { id: string; title: string; body: string; createdAt: string }[];
  proposals: { id: string; title: string; kind: string; open: boolean; tally: { votes: number }[] }[];
}

/** Public project page: about, verification, tokenomics, roadmap, pools, announcements, governance; join the community. */
export function ProjectPage({ slug }: { slug: string }) {
  const { session, openModal } = useWallet();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<Data>(`/api/creator/projects/${slug}`).then(setD).catch((e) => setErr((e as Error).message)), [slug]);
  useEffect(() => { void load(); }, [load, session]);
  if (err) return <Notice tone="down" className="my-10 max-w-xl mx-auto" title="Project unavailable">{err}</Notice>;
  if (!d) return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
  const p = d.project;
  async function toggle() {
    if (!session) { openModal(); return; }
    try { await api(`/api/creator/projects/${slug}/members`, { method: d!.role ? "DELETE" : "POST" }); await load(); } catch (e) { setErr((e as Error).message); }
  }
  const links = Object.entries(p.links).filter(([, v]) => v) as [string, string][];
  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24" data-testid="project-page">
      <header className="rounded-[28px] bg-surface border border-line p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[30px] sm:text-[38px] font-semibold tracking-tight leading-tight">{p.name}</h1>
          <StatusBadge status={p.status} />{p.sponsored && <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold text-muted">Sponsored</span>}
        </div>
        {p.tagline && <p className="mt-1 text-[16px] text-muted">{p.tagline}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant={d.role ? "subtle" : "primary"} onClick={toggle} data-testid="join-project" disabled={d.role === "owner"}><Users size={14} />{d.role ? (d.role === "owner" ? "You own this project" : "Joined · Leave") : "Join community"}</Button>
          <span className="text-[13px] text-muted num">{d.members.length} members</span>
          {(d.role === "owner" || d.role === "admin") && <Link href={`/create/${p.slug}`} className="text-[13px] text-brand">Manage</Link>}
          <span className="flex-1" />
          {links.map(([k, v]) => <a key={k} href={v} target="_blank" rel="noopener noreferrer nofollow" className="text-[13px] text-muted hover:text-fg inline-flex items-center gap-1 capitalize">{k}<ExternalLink size={12} /></a>)}
        </div>
        <p className="mt-3 text-[12.5px] text-faint">Verification: {p.verification.level === "none" ? "not verified" : `${p.verification.level}${p.verification.reviewedAt ? ` · ${new Date(p.verification.reviewedAt).toLocaleDateString()}` : ""}`}. Verification confirms identity and project details, not quality or future performance.</p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Section title="About"><p className="text-[14.5px] whitespace-pre-wrap">{p.description || "No description yet."}</p></Section>
          {p.roadmap.length > 0 && (
            <Section title="Roadmap"><ol className="space-y-2">{p.roadmap.map((r, i) => (
              <li key={i} className="flex gap-3"><span className={`mt-1 h-2.5 w-2.5 rounded-full shrink-0 ${r.status === "done" ? "bg-[var(--brand-fill)]" : r.status === "in_progress" ? "bg-warn" : "bg-surface-3"}`} /><div><div className="text-[14px] font-medium">{r.title} <span className="text-faint font-normal">{r.target}</span></div>{r.detail && <div className="text-[13px] text-muted">{r.detail}</div>}</div></li>
            ))}</ol></Section>
          )}
          {p.tokenomics.allocations.length > 0 && (
            <Section title={`Tokenomics · ${p.tokenomics.symbol}`}>
              <p className="text-[13px] text-muted mb-3">Total supply {Number(p.tokenomics.totalSupply).toLocaleString()} · {p.tokenomics.chains.join(", ") || "chain not chosen"}</p>
              <AllocationChart allocations={p.tokenomics.allocations} />
              <ul className="mt-3 text-[12.5px] text-muted space-y-0.5">{p.tokenomics.allocations.map((a) => <li key={a.label}>{a.label}: {a.cliffMonths ? `${a.cliffMonths}-month cliff, ` : ""}{a.vestingMonths ? `vests over ${a.vestingMonths} months` : "unlocked at launch"}</li>)}</ul>
            </Section>
          )}
          <Section title="Announcements">{d.announcements.length ? <ul className="space-y-3">{d.announcements.map((a) => <li key={a.id}><div className="font-medium text-[14px]">{a.title}</div><p className="text-[13px] text-muted whitespace-pre-wrap">{a.body}</p><div className="text-[11.5px] text-faint">{new Date(a.createdAt).toLocaleString()}</div></li>)}</ul> : <p className="text-sm text-muted">No announcements yet.</p>}</Section>
        </div>
        <div className="space-y-4">
          <Section title="Community pools" testId="project-pools">
            {d.pools.filter((x) => x.contract).length ? <ul className="space-y-2">{d.pools.filter((x) => x.contract).map((x) => (
              <li key={x.id}><Link href={`/pools/${x.id}`} className="block rounded-xl bg-surface-2 px-3 py-2.5 hover:bg-surface-3"><div className="flex items-center gap-2"><span className="font-medium text-[14px] flex-1">{x.name}</span><EnvBadge environment={x.environment} /></div><div className="text-[12.5px] text-muted capitalize">{x.kind} · goal {x.goal} USDC</div></Link></li>
            ))}</ul> : <p className="text-sm text-muted">No pools open.</p>}
          </Section>
          <Section title="Governance">
            {d.proposals.length ? <ul className="space-y-2">{d.proposals.slice(0, 8).map((x) => <li key={x.id}><Link href={`/proposals/${x.id}`} className="block text-[13.5px] hover:underline">{x.title} <span className={`text-[12px] ${x.open ? "text-brand" : "text-faint"}`}>{x.open ? "· open" : "· closed"}</span></Link></li>)}</ul> : <p className="text-sm text-muted">No proposals yet.</p>}
          </Section>
        </div>
      </div>
    </div>
  );
}
