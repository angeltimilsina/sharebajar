"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Lock, Plus } from "lucide-react";
import { useWallet } from "../wallet/WalletProvider";
import { Button, Notice } from "../ui/primitives";
import { api } from "@/lib/creator/client";
import { CATEGORIES, type Tokenomics } from "@/lib/creator/model";
import type { Project } from "@/lib/creator/store";
import { Field, input, Section, StatusBadge, textarea } from "./shared";
import { TokenomicsEditor } from "./TokenomicsEditor";

export const WORKFLOW = ["Create project", "Configure tokenomics", "Community pools", "Verify project", "Compliance review", "Launch token", "Establish liquidity", "Marketplace listing"];

/** Creator Studio home: the launch workflow, your projects, and a new-project form. */
export function CreatorStudio() {
  const router = useRouter();
  const { session, openModal } = useWallet();
  const [mine, setMine] = useState<Project[] | null>(null);
  const [directory, setDirectory] = useState<Project[] | null>(null);
  useEffect(() => { api<{ projects: Project[] }>("/api/creator/projects").then((b) => setDirectory(b.projects)).catch(() => setDirectory([])); }, []);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", tagline: "", category: "community", description: "", website: "", twitter: "", github: "", docs: "" });
  const [tok, setTok] = useState<Tokenomics>({ symbol: "", totalSupply: "", chains: ["base"], allocations: [{ label: "Community", pct: 50, cliffMonths: 0, vestingMonths: 0 }, { label: "Team", pct: 20, cliffMonths: 12, vestingMonths: 36 }, { label: "Treasury", pct: 30, cliffMonths: 0, vestingMonths: 48 }] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => { api<{ projects: Project[] }>("/api/creator/projects?mine=1").then((b) => setMine(b.projects)).catch(() => setMine([])); }, []);
  useEffect(() => { if (session) load(); else setMine(null); }, [session, load]);

  async function create() {
    setBusy(true); setErr(null);
    try {
      const b = await api<{ project: Project }>("/api/creator/projects", { method: "POST", body: { ...form, links: { website: form.website, twitter: form.twitter, github: form.github, docs: form.docs }, tokenomics: tok.symbol || tok.totalSupply ? tok : {} } });
      router.push(`/create/${b.project.slug}`);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-5 pb-24" data-testid="creator-studio">
      <header className="pt-2">
        <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-brand">Creator Studio</p>
        <h1 className="mt-1 text-[32px] sm:text-[42px] font-semibold tracking-tight leading-[1.08]">Create. Fund. Launch.</h1>
        <p className="mt-2 text-[15px] text-muted max-w-2xl">Set up a project, design its tokenomics, open transparent community pools with milestone escrow, and launch across chains. Funds sit in escrow smart contracts (not yet independently audited), never with BAJAR.</p>
      </header>

      <ol className="grid gap-2 grid-cols-2 sm:grid-cols-4" aria-label="Launch workflow" data-testid="workflow">
        {WORKFLOW.map((s, i) => (
          <li key={s} className="rounded-2xl bg-surface border border-line px-3 py-2.5 text-[13px]"><span className="text-faint num">{i + 1}</span> <span className="font-medium">{s}</span></li>
        ))}
      </ol>
      <Notice tone="warn" title="Testnet MVP">Community pools run on Base Sepolia with test USDC. Mainnet pools, public fundraising and token sales stay disabled until the compliance requirements are met.</Notice>

      {!session ? (
        <div className="rounded-[22px] bg-surface border border-line p-6 text-center" data-testid="creator-signin">
          <Lock className="mx-auto text-faint" size={22} />
          <p className="mt-2 text-[15px]">Connect your wallet to create a project.</p>
          <p className="text-[12.5px] text-faint">Connecting signs you in with one signature — no transaction, no fees.</p>
          <Button className="mt-3" onClick={openModal}>Connect wallet</Button>
        </div>
      ) : (
        <>
          <Section title="Your projects" action={!open && <Button size="sm" onClick={() => setOpen(true)} data-testid="new-project"><Plus size={14} />New project</Button>} testId="my-projects">
            {mine === null ? <p className="text-sm text-muted">Loading…</p> : !mine.length ? <p className="text-sm text-muted">No projects yet.</p> : (
              <ul className="divide-y divide-[var(--border)]">{mine.map((p) => (
                <li key={p.id}><Link href={`/create/${p.slug}`} className="flex items-center gap-3 py-3 hover:bg-surface-2 rounded-xl px-2 -mx-2">
                  <div className="min-w-0 flex-1"><div className="font-medium truncate">{p.name}</div><div className="text-[12.5px] text-faint truncate">{p.tagline || p.category}</div></div>
                  <StatusBadge status={p.status} /><ArrowRight size={16} className="text-faint" />
                </Link></li>
              ))}</ul>
            )}
          </Section>

          {open && (
            <Section title="New project" testId="new-project-form">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Project name"><input className={input} value={form.name} maxLength={64} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Project name" /></Field>
                <Field label="Category"><select className={input} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} aria-label="Category">{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                <div className="sm:col-span-2"><Field label="Tagline"><input className={input} value={form.tagline} maxLength={140} onChange={(e) => setForm({ ...form, tagline: e.target.value })} aria-label="Tagline" /></Field></div>
                <div className="sm:col-span-2"><Field label="Description" hint="What you're building, for whom, and how funds will be used. 100+ characters before you can submit for verification."><textarea rows={5} className={textarea} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} aria-label="Description" /></Field></div>
                <Field label="Website"><input className={input} value={form.website} placeholder="https://" onChange={(e) => setForm({ ...form, website: e.target.value })} aria-label="Website" /></Field>
                <Field label="Docs"><input className={input} value={form.docs} placeholder="https://" onChange={(e) => setForm({ ...form, docs: e.target.value })} aria-label="Docs" /></Field>
                <Field label="X / Twitter"><input className={input} value={form.twitter} placeholder="https://x.com/…" onChange={(e) => setForm({ ...form, twitter: e.target.value })} aria-label="Twitter" /></Field>
                <Field label="GitHub"><input className={input} value={form.github} placeholder="https://github.com/…" onChange={(e) => setForm({ ...form, github: e.target.value })} aria-label="GitHub" /></Field>
              </div>
              <h3 className="mt-5 mb-2 text-[15px] font-semibold">Tokenomics <span className="text-[12.5px] font-normal text-faint">(optional now, editable later)</span></h3>
              <TokenomicsEditor value={tok} onChange={setTok} />
              {err && <div className="mt-3 rounded-xl bg-down/10 text-down px-3 py-2 text-[13px]" data-testid="create-error">{err}</div>}
              <div className="mt-4 flex gap-2">
                <Button onClick={create} disabled={busy || form.name.trim().length < 2} data-testid="create-project">{busy ? "Creating…" : <><Check size={15} />Create project</>}</Button>
                <Button variant="subtle" onClick={() => setOpen(false)}>Cancel</Button>
              </div>
            </Section>
          )}
        </>
      )}

      <Section title="Discover projects" testId="project-directory">
        {directory === null ? <p className="text-sm text-muted">Loading…</p> : !directory.length ? <p className="text-sm text-muted">No projects submitted yet.</p> : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{directory.map((p) => (
            <li key={p.id}><Link href={`/p/${p.slug}`} className="block h-full rounded-2xl bg-surface-2 p-3.5 hover:bg-surface-3">
              <div className="flex items-center gap-2"><span className="font-medium flex-1 truncate">{p.name}</span>{p.sponsored ? <span className="text-[11px] font-semibold text-muted">Sponsored</span> : <StatusBadge status={p.status} />}</div>
              <p className="mt-1 text-[12.5px] text-muted line-clamp-2">{p.tagline || p.description.slice(0, 120)}</p>
              <p className="mt-2 text-[12px] text-faint capitalize">{p.category} · {p.members ?? 0} members</p>
            </Link></li>
          ))}</ul>
        )}
      </Section>
    </div>
  );
}
