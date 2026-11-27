"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { Check, ExternalLink, Megaphone, Plus } from "lucide-react";
import { useWallet } from "../wallet/WalletProvider";
import { Button, Notice } from "../ui/primitives";
import { api, fmtUnits } from "@/lib/creator/client";
import { POOL_KINDS, type Tokenomics } from "@/lib/creator/model";
import { POOL_NETWORKS } from "@/lib/creator/networks";
import type { Project } from "@/lib/creator/store";
import { Addr, AllocationChart, EnvBadge, Field, input, Section, StatusBadge, textarea } from "./shared";
import { TokenomicsEditor } from "./TokenomicsEditor";
import { WORKFLOW } from "./CreatorStudio";

type Tab = "overview" | "projects" | "community" | "pools" | "tokenomics" | "governance" | "analytics" | "treasury" | "settings";
const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "projects", label: "Projects" }, { id: "community", label: "Community" }, { id: "pools", label: "Pools" },
  { id: "tokenomics", label: "Tokenomics" }, { id: "governance", label: "Governance" }, { id: "analytics", label: "Analytics" }, { id: "treasury", label: "Treasury" }, { id: "settings", label: "Settings" },
];

export interface PoolRow { id: string; kind: string; name: string; network: string; environment: "testnet" | "mainnet"; goal: string; goalUnits: string; contract: string | null; status: string; signers: string[]; threshold: number; deadline: string }
interface Data {
  project: Project; role: string | null; members: { address: string; role: string; joinedAt: string }[]; pools: PoolRow[];
  announcements: { id: string; title: string; body: string; author: string; createdAt: string }[];
  proposals: { id: string; title: string; kind: string; voting: string; open: boolean; endsAt: string; tally: { choice: string; weight: string; votes: number }[] }[];
  audit: { seq: number; at: string; actor: string; action: string; hash: string }[]; mainnet: { ok: boolean; reason?: string };
}

/** Creator dashboard for one project. Edits are role-gated on the server; this only shows what the viewer's role allows. */
export function CreatorDashboard({ slug }: { slug: string }) {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = (TABS.find((t) => t.id === sp.get("tab"))?.id ?? "overview") as Tab;
  const { session, openModal } = useWallet();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<Data>(`/api/creator/projects/${slug}`).then((x) => { setD(x); setErr(null); }).catch((e) => setErr((e as Error).message)), [slug]);
  useEffect(() => { void load(); }, [load, session]);
  const go = (t: Tab) => (t === "projects" ? router.push("/create") : router.replace(`/create/${slug}?tab=${t}`));

  if (err) return <Notice tone="down" className="my-10 max-w-xl mx-auto" title="Can't open this project">{err}{!session && <> <button className="underline" onClick={openModal}>Connect wallet</button></>}</Notice>;
  if (!d) return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
  const admin = d.role === "owner" || d.role === "admin";
  const p = d.project;

  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24" data-testid="creator-dashboard">
      <header className="flex flex-wrap items-center gap-3 pt-1">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] text-faint"><Link href="/create" className="hover:text-fg">Creator Studio</Link> / {p.name}</div>
          <h1 className="text-[28px] font-semibold tracking-tight leading-tight truncate">{p.name}</h1>
        </div>
        <StatusBadge status={p.status} />
        <Link href={`/p/${p.slug}`} className="h-9 px-3.5 rounded-full bg-surface-2 text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-surface-3" data-testid="view-public">Public page<ExternalLink size={13} /></Link>
      </header>
      {!d.role && <Notice tone="info">You&apos;re viewing a project you don&apos;t manage. Connect the owner&apos;s wallet to edit it.</Notice>}
      <div className="flex gap-1 overflow-x-auto scroll-thin border-b border-line" role="tablist">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => go(t.id)} data-testid={`tab-${t.id}`}
          className={clsx("shrink-0 px-3 h-10 text-[14px] font-medium border-b-2 -mb-px", tab === t.id ? "border-[var(--brand-fill)] text-fg" : "border-transparent text-muted hover:text-fg")}>{t.label}</button>)}
      </div>
      {tab === "overview" && <Overview d={d} admin={admin} reload={load} go={go} />}
      {tab === "community" && <Community d={d} reload={load} />}
      {tab === "pools" && <Pools d={d} admin={admin} reload={load} />}
      {tab === "tokenomics" && <TokenomicsTab d={d} admin={admin} reload={load} />}
      {tab === "governance" && <Governance d={d} reload={load} />}
      {tab === "analytics" && <Analytics slug={slug} admin={admin} />}
      {tab === "treasury" && <Treasury d={d} />}
      {tab === "settings" && <Settings d={d} admin={admin} reload={load} />}
    </div>
  );
}

function Overview({ d, admin, reload, go }: { d: Data; admin: boolean; reload: () => void; go: (t: Tab) => void }) {
  const p = d.project;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const deployed = d.pools.filter((x) => x.contract).length;
  const steps: { done: boolean; note: string; action?: { label: string; onClick: () => void } }[] = [
    { done: true, note: "Profile and page created" },
    { done: p.tokenomics.allocations.length > 0, note: p.tokenomics.allocations.length ? `${p.tokenomics.symbol} · ${p.tokenomics.allocations.length} allocations` : "Not configured", action: { label: "Edit", onClick: () => go("tokenomics") } },
    { done: deployed > 0, note: d.pools.length ? `${d.pools.length} pool(s), ${deployed} deployed` : "No pools yet", action: { label: "Pools", onClick: () => go("pools") } },
    { done: p.status === "verified" || p.status === "launched", note: p.status === "in_review" ? "Under review" : p.status === "rejected" ? `Changes needed${p.verification.note ? `: ${p.verification.note}` : ""}` : p.verification.level !== "none" ? `Verified (${p.verification.level})` : "Not submitted" },
    { done: p.compliance.status === "approved", note: { not_started: "Not requested", pending: "Pending review", approved: `Approved${p.compliance.jurisdictions?.length ? ` · ${p.compliance.jurisdictions.join(", ")}` : ""}`, rejected: "Not approved" }[p.compliance.status] },
    { done: !!p.launch, note: p.launch ? `${p.launch.chain} · ${p.launch.token.slice(0, 10)}…` : "Use the Launchpad, then link the token", action: { label: "Launchpad", onClick: () => { location.href = "/launchpad"; } } },
    { done: false, note: p.launch ? "Create a trading pool from the token manager" : "After launch" },
    { done: (p.status === "verified" || p.status === "launched") && !!p.launch, note: p.status === "verified" || p.status === "launched" ? "Listed in the public directory" : "Listed once verified" },
  ];
  async function submit(compliance: boolean) {
    setBusy(true); setMsg(null);
    try { await api(`/api/creator/projects/${p.slug}/review`, { method: "POST", body: { compliance } }); setMsg("Submitted for review."); reload(); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Section title="Launch workflow" testId="overview-workflow">
        <ol className="space-y-2">{WORKFLOW.map((s, i) => (
          <li key={s} className="flex items-center gap-3 rounded-xl bg-surface-2 px-3 py-2.5">
            <span className={clsx("h-6 w-6 rounded-full grid place-items-center text-[12px] font-semibold shrink-0", steps[i].done ? "bg-brand-fill text-brand-ink" : "bg-surface text-faint")}>{steps[i].done ? <Check size={13} /> : i + 1}</span>
            <div className="min-w-0 flex-1"><div className="text-[14px] font-medium">{s}</div><div className="text-[12.5px] text-muted truncate">{steps[i].note}</div></div>
            {steps[i].action && admin && <button onClick={steps[i].action!.onClick} className="text-[12.5px] text-brand shrink-0">{steps[i].action!.label}</button>}
          </li>
        ))}</ol>
        {admin && (p.status === "draft" || p.status === "rejected") && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => submit(false)} disabled={busy} data-testid="submit-review">Submit for verification</Button>
            <Button size="sm" variant="subtle" onClick={() => submit(true)} disabled={busy}>Submit + request compliance review</Button>
          </div>
        )}
        {msg && <p className="mt-2 text-[13px] text-muted" data-testid="overview-msg">{msg}</p>}
      </Section>
      <div className="space-y-4">
        <Section title="At a glance">
          <dl className="grid grid-cols-2 gap-3 text-[13px]">
            <div><dt className="text-faint">Members</dt><dd className="text-[20px] font-semibold num">{d.members.length}</dd></div>
            <div><dt className="text-faint">Pools</dt><dd className="text-[20px] font-semibold num">{d.pools.length}</dd></div>
            <div><dt className="text-faint">Proposals</dt><dd className="text-[20px] font-semibold num">{d.proposals.length}</dd></div>
            <div><dt className="text-faint">Your role</dt><dd className="text-[15px] font-semibold capitalize">{d.role ?? "visitor"}</dd></div>
          </dl>
        </Section>
        <Section title="Accountability log">
          <ul className="space-y-1.5 text-[12.5px] max-h-64 overflow-y-auto scroll-thin" data-testid="audit-log">{d.audit.map((a) => (
            <li key={a.seq} className="flex justify-between gap-2"><span className="truncate">{a.action.replace(".", " · ")}</span><span className="text-faint num shrink-0" title={`hash ${a.hash}`}>{new Date(a.at).toLocaleDateString()}</span></li>
          ))}</ul>
          <p className="mt-2 text-[11.5px] text-faint">Hash-chained: editing any past entry is detectable.</p>
        </Section>
      </div>
    </div>
  );
}

function Community({ d, reload }: { d: Data; reload: () => void }) {
  const [a, setA] = useState({ title: "", body: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const canPost = d.role === "owner" || d.role === "admin" || d.role === "moderator";
  async function post() {
    try { await api(`/api/creator/projects/${d.project.slug}/announcements`, { method: "POST", body: a }); setA({ title: "", body: "" }); setMsg(null); reload(); } catch (e) { setMsg((e as Error).message); }
  }
  async function role(address: string, r: string) {
    try { await api(`/api/creator/projects/${d.project.slug}/members`, { method: "PATCH", body: { address, role: r } }); reload(); } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Section title={`Members (${d.members.length})`} testId="members">
        <ul className="divide-y divide-[var(--border)] text-[13.5px]">{d.members.map((m) => (
          <li key={m.address} className="flex items-center gap-2 py-2">
            <Addr a={m.address} /><span className="flex-1" />
            {d.role === "owner" && m.role !== "owner" ? (
              <select value={m.role} onChange={(e) => role(m.address, e.target.value)} className="h-8 rounded-lg bg-surface-2 px-2 text-[13px]" aria-label={`Role for ${m.address}`}>
                {["admin", "moderator", "member"].map((r) => <option key={r}>{r}</option>)}
              </select>
            ) : <span className="capitalize text-muted">{m.role}</span>}
          </li>
        ))}</ul>
      </Section>
      <Section title="Announcements" testId="announcements">
        {canPost && (
          <div className="space-y-2 mb-4">
            <input className={input} placeholder="Title" value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} aria-label="Announcement title" />
            <textarea rows={3} className={textarea} placeholder="Message to your community" value={a.body} onChange={(e) => setA({ ...a, body: e.target.value })} aria-label="Announcement message" />
            <Button size="sm" onClick={post} data-testid="post-announcement"><Megaphone size={14} />Post</Button>
          </div>
        )}
        {msg && <p className="text-[13px] text-down mb-2">{msg}</p>}
        <ul className="space-y-3">{d.announcements.map((x) => <li key={x.id}><div className="text-[14px] font-medium">{x.title}</div><p className="text-[13px] text-muted whitespace-pre-wrap">{x.body}</p><div className="text-[11.5px] text-faint">{new Date(x.createdAt).toLocaleString()}</div></li>)}</ul>
        {!d.announcements.length && <p className="text-sm text-muted">No announcements yet.</p>}
      </Section>
    </div>
  );
}

const DEFAULT_POOL = {
  kind: "development", name: "", objective: "", network: "base-sepolia", goal: "", signers: "", threshold: 2, days: 30,
  milestones: [{ title: "", pct: 50, detail: "" }, { title: "", pct: 50, detail: "" }],
  withdrawalConditions: "Funds are released one milestone at a time after the required signer approvals on-chain.",
  risks: "", rights: "Full refund if the goal isn't met by the deadline. Pro-rata refund of unreleased funds if the signers cancel the pool. Contributions confer no ownership, profit or token rights.",
};

function Pools({ d, admin, reload }: { d: Data; admin: boolean; reload: () => void }) {
  const [f, setF] = useState(DEFAULT_POOL);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true); setMsg(null);
    try {
      const b = await api<{ pool: { id: string } }>(`/api/creator/projects/${d.project.slug}/pools`, { method: "POST", body: {
        ...f, signers: f.signers.split(/[\s,]+/).filter(Boolean), deadline: new Date(Date.now() + f.days * 86400_000).toISOString(),
      } });
      location.href = `/pools/${b.pool.id}`;
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  const msTotal = f.milestones.reduce((s, m) => s + (Number(m.pct) || 0), 0);
  return (
    <div className="space-y-4">
      <Section title="Community pools" action={admin && !open && <Button size="sm" onClick={() => setOpen(true)} data-testid="new-pool"><Plus size={14} />New pool</Button>} testId="pools-tab">
        {!d.pools.length ? <p className="text-sm text-muted">No pools yet. Each pool is its own escrow contract with milestones, signers and refund rules.</p> : (
          <ul className="divide-y divide-[var(--border)]">{d.pools.map((x) => (
            <li key={x.id}><Link href={`/pools/${x.id}`} className="flex flex-wrap items-center gap-2 py-3 hover:bg-surface-2 rounded-xl px-2 -mx-2">
              <div className="min-w-0 flex-1"><div className="font-medium">{x.name}</div><div className="text-[12.5px] text-faint capitalize">{x.kind} · goal {x.goal} USDC · {x.threshold}-of-{x.signers.length} signers</div></div>
              <EnvBadge environment={x.environment} /><StatusBadge status={x.contract ? x.status : "draft"} />
            </Link></li>
          ))}</ul>
        )}
      </Section>
      {open && (
        <Section title="New community pool" testId="pool-form">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Type"><select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Pool type">{POOL_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label} — {k.purpose}</option>)}</select></Field>
            <Field label="Network"><select className={input} value={f.network} onChange={(e) => setF({ ...f, network: e.target.value })} aria-label="Network">{POOL_NETWORKS.map((n) => <option key={n.id} value={n.id} disabled={n.environment === "mainnet" && !d.mainnet.ok}>{n.name}{n.environment === "mainnet" && !d.mainnet.ok ? " (locked)" : ""}</option>)}</select></Field>
            <Field label="Pool name"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Pool name" /></Field>
            <Field label="Goal (USDC)" hint="A hard cap: contributions stop at the goal."><input className={input} inputMode="decimal" value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} aria-label="Goal" /></Field>
            <div className="sm:col-span-2"><Field label="Funding objective"><textarea rows={3} className={textarea} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} aria-label="Funding objective" /></Field></div>
            <div className="sm:col-span-2"><Field label="Signer wallets (EVM, comma or space separated)" hint="Independent people who approve each milestone release on-chain. Your own wallet (the beneficiary) can't be a signer."><textarea rows={2} className={textarea} value={f.signers} onChange={(e) => setF({ ...f, signers: e.target.value })} aria-label="Signers" /></Field></div>
            <Field label="Approvals needed"><input className={input} inputMode="numeric" value={f.threshold} onChange={(e) => setF({ ...f, threshold: Number(e.target.value) || 1 })} aria-label="Approvals needed" /></Field>
            <Field label="Deadline (days from now)"><input className={input} inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) || 30 })} aria-label="Deadline days" /></Field>
          </div>
          <h3 className="mt-4 mb-2 text-[14px] font-semibold">Milestones <span className={`num text-[12.5px] ${msTotal === 100 ? "text-brand" : "text-warn"}`}>{msTotal}% of 100%</span></h3>
          {f.milestones.map((m, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_80px] gap-2 mb-2">
              <input className={`${input} !mt-0`} placeholder={`Milestone ${i + 1}`} value={m.title} onChange={(e) => setF({ ...f, milestones: f.milestones.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} aria-label={`Milestone ${i + 1} title`} />
              <input className={`${input} !mt-0`} inputMode="decimal" value={m.pct} onChange={(e) => setF({ ...f, milestones: f.milestones.map((x, j) => (j === i ? { ...x, pct: Number(e.target.value) } : x)) })} aria-label={`Milestone ${i + 1} percent`} />
            </div>
          ))}
          <button type="button" className="text-[13px] text-brand" onClick={() => setF({ ...f, milestones: [...f.milestones, { title: "", pct: 0, detail: "" }] })}>+ Milestone</button>
          <div className="mt-3 grid gap-3">
            <Field label="Withdrawal conditions"><textarea rows={2} className={textarea} value={f.withdrawalConditions} onChange={(e) => setF({ ...f, withdrawalConditions: e.target.value })} aria-label="Withdrawal conditions" /></Field>
            <Field label="Risks for contributors" hint="Be specific: what could go wrong, and what isn't guaranteed."><textarea rows={3} className={textarea} value={f.risks} onChange={(e) => setF({ ...f, risks: e.target.value })} aria-label="Risks" /></Field>
            <Field label="Contributor rights"><textarea rows={3} className={textarea} value={f.rights} onChange={(e) => setF({ ...f, rights: e.target.value })} aria-label="Rights" /></Field>
          </div>
          {msg && <div className="mt-3 rounded-xl bg-down/10 text-down px-3 py-2 text-[13px]" data-testid="pool-error">{msg}</div>}
          <div className="mt-4 flex gap-2"><Button onClick={create} disabled={busy} data-testid="create-pool">{busy ? "Saving…" : "Save pool terms"}</Button><Button variant="subtle" onClick={() => setOpen(false)}>Cancel</Button></div>
          <p className="mt-2 text-[12px] text-faint">Next you deploy the pool contract from your wallet. Its terms can&apos;t be changed after deployment.</p>
        </Section>
      )}
    </div>
  );
}

function TokenomicsTab({ d, admin, reload }: { d: Data; admin: boolean; reload: () => void }) {
  const [t, setT] = useState<Tokenomics>(d.project.tokenomics.symbol ? d.project.tokenomics : { symbol: "", totalSupply: "", chains: [], allocations: [] });
  const [msg, setMsg] = useState<string | null>(null);
  async function save() {
    try { await api(`/api/creator/projects/${d.project.slug}`, { method: "PATCH", body: { tokenomics: t } }); setMsg("Saved."); reload(); } catch (e) { setMsg((e as Error).message); }
  }
  if (!admin) return <Section title="Tokenomics">{d.project.tokenomics.allocations.length ? <AllocationChart allocations={d.project.tokenomics.allocations} /> : <p className="text-sm text-muted">Not configured.</p>}</Section>;
  return (
    <Section title="Tokenomics" testId="tokenomics-tab">
      <TokenomicsEditor value={t} onChange={setT} />
      <div className="mt-4 flex items-center gap-3"><Button onClick={save} data-testid="save-tokenomics">Save tokenomics</Button>{msg && <span className="text-[13px] text-muted">{msg}</span>}</div>
      {d.project.status === "verified" && <p className="mt-2 text-[12px] text-warn">Changing tokenomics after verification sends the project back for review.</p>}
    </Section>
  );
}

function Governance({ d, reload }: { d: Data; reload: () => void }) {
  const [f, setF] = useState({ kind: "general", title: "", body: "", voting: "one_member_one_vote", poolId: "", milestone: 0, days: 7 });
  const [msg, setMsg] = useState<string | null>(null);
  const can = d.role === "owner" || d.role === "admin" || d.role === "moderator";
  async function create() {
    try { await api(`/api/creator/projects/${d.project.slug}/proposals`, { method: "POST", body: f }); setF({ ...f, title: "", body: "" }); setMsg(null); reload(); } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Section title="Proposals" testId="proposals">
        {!d.proposals.length ? <p className="text-sm text-muted">No proposals yet.</p> : (
          <ul className="divide-y divide-[var(--border)]">{d.proposals.map((x) => (
            <li key={x.id}><Link href={`/proposals/${x.id}`} className="block py-3 hover:bg-surface-2 rounded-xl px-2 -mx-2">
              <div className="flex items-center gap-2"><span className="font-medium flex-1">{x.title}</span><span className={`text-[12px] ${x.open ? "text-brand" : "text-faint"}`}>{x.open ? "Open" : "Closed"}</span></div>
              <div className="text-[12.5px] text-faint">{x.kind.replace("_", " ")} · {x.voting === "one_member_one_vote" ? "1 member, 1 vote" : "weighted by contribution"} · {x.tally.reduce((s, t) => s + t.votes, 0)} votes</div>
            </Link></li>
          ))}</ul>
        )}
      </Section>
      {can && (
        <Section title="New proposal" testId="proposal-form">
          <div className="space-y-2.5">
            <Field label="Type"><select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Proposal type">
              <option value="general">General</option><option value="treasury_expenditure">Treasury expenditure</option><option value="milestone_approval">Milestone approval</option><option value="parameter">Parameter change</option>
            </select></Field>
            <Field label="Voting"><select className={input} value={f.voting} onChange={(e) => setF({ ...f, voting: e.target.value })} aria-label="Voting rights">
              <option value="one_member_one_vote">One member, one vote</option><option value="contribution_weighted">Weighted by pool contribution</option>
            </select></Field>
            {(f.voting === "contribution_weighted" || f.kind !== "general") && (
              <Field label="Pool"><select className={input} value={f.poolId} onChange={(e) => setF({ ...f, poolId: e.target.value })} aria-label="Pool"><option value="">Choose…</option>{d.pools.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
            )}
            {f.kind === "milestone_approval" && <Field label="Milestone #"><input className={input} inputMode="numeric" value={f.milestone + 1} onChange={(e) => setF({ ...f, milestone: Math.max(0, (Number(e.target.value) || 1) - 1) })} aria-label="Milestone number" /></Field>}
            <Field label="Title"><input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Proposal title" /></Field>
            <Field label="Description"><textarea rows={4} className={textarea} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} aria-label="Proposal description" /></Field>
            <Field label="Voting period (days)"><input className={input} inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: Number(e.target.value) || 7 })} aria-label="Voting days" /></Field>
            {msg && <p className="text-[13px] text-down">{msg}</p>}
            <Button onClick={create} data-testid="create-proposal">Open proposal</Button>
            {f.kind !== "general" && <p className="text-[12px] text-faint">Advisory: the pool releases funds only when its signers approve on-chain.</p>}
          </div>
        </Section>
      )}
    </div>
  );
}

function Analytics({ slug, admin }: { slug: string; admin: boolean }) {
  const [a, setA] = useState<{ members: { total: number; byDay: { day: string; joined: number }[] }; pools: { id: string; name: string; raisedUnits: string; releasedUnits: string; participants: number }[]; governance: { proposals: number; votes: number; voters: number }; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (admin) api<NonNullable<typeof a>>(`/api/creator/projects/${slug}/analytics`).then(setA).catch((e) => setErr((e as Error).message)); }, [slug, admin]);
  if (!admin) return <Notice tone="info">Analytics are visible to the project&apos;s owner and admins.</Notice>;
  if (err) return <Notice tone="down">{err}</Notice>;
  if (!a) return <p className="text-sm text-muted">Loading…</p>;
  const max = Math.max(1, ...a.members.byDay.map((x) => x.joined));
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="analytics">
      <Section title={`Community · ${a.members.total} members`}>
        <div className="flex items-end gap-1 h-28" aria-label="Members joined per day">{a.members.byDay.slice(-30).map((x) => <div key={x.day} title={`${x.day}: ${x.joined}`} className="flex-1 bg-[var(--brand-fill)] rounded-t" style={{ height: `${(x.joined / max) * 100}%` }} />)}</div>
      </Section>
      <Section title="Governance">
        <dl className="grid grid-cols-3 gap-3 text-center"><div><dt className="text-[12px] text-faint">Proposals</dt><dd className="text-[22px] font-semibold num">{a.governance.proposals}</dd></div><div><dt className="text-[12px] text-faint">Votes</dt><dd className="text-[22px] font-semibold num">{a.governance.votes}</dd></div><div><dt className="text-[12px] text-faint">Voters</dt><dd className="text-[22px] font-semibold num">{a.governance.voters}</dd></div></dl>
      </Section>
      <Section title="Pool funding">
        {!a.pools.length ? <p className="text-sm text-muted">No pools yet.</p> : <table className="w-full text-[13px]"><thead><tr className="text-faint text-left"><th className="font-normal">Pool</th><th className="font-normal text-right">Raised</th><th className="font-normal text-right">Released</th><th className="font-normal text-right">Contributors</th></tr></thead>
          <tbody>{a.pools.map((x) => <tr key={x.id}><td className="py-1">{x.name}</td><td className="text-right num">{fmtUnits(x.raisedUnits)}</td><td className="text-right num">{fmtUnits(x.releasedUnits)}</td><td className="text-right num">{x.participants}</td></tr>)}</tbody></table>}
        <p className="mt-2 text-[12px] text-faint">{a.note}</p>
      </Section>
    </div>
  );
}

function Treasury({ d }: { d: Data }) {
  return (
    <Section title="Treasury" testId="treasury-tab">
      <p className="text-[13.5px] text-muted mb-3">Project funds live in each pool&apos;s escrow contract, controlled by its signers — never by BAJAR or a single person. Open a pool for its live on-chain balance, releases and refunds.</p>
      {!d.pools.length ? <p className="text-sm text-muted">No pools yet.</p> : (
        <ul className="divide-y divide-[var(--border)] text-[13.5px]">{d.pools.map((x) => (
          <li key={x.id} className="py-2.5 flex flex-wrap items-center gap-2">
            <Link href={`/pools/${x.id}`} className="font-medium hover:underline flex-1">{x.name}</Link>
            <span className="text-faint">{x.threshold}-of-{x.signers.length} multisig</span>
            {x.contract ? <Addr a={x.contract} href={`${POOL_NETWORKS.find((n) => n.id === x.network)?.explorer.address}${x.contract}`} /> : <span className="text-faint">not deployed</span>}
          </li>
        ))}</ul>
      )}
    </Section>
  );
}

function Settings({ d, admin, reload }: { d: Data; admin: boolean; reload: () => void }) {
  const p = d.project;
  const [f, setF] = useState({ name: p.name, tagline: p.tagline, description: p.description, ...{ website: p.links.website ?? "", twitter: p.links.twitter ?? "", telegram: p.links.telegram ?? "", discord: p.links.discord ?? "", github: p.links.github ?? "", docs: p.links.docs ?? "" } });
  const [roadmap, setRoadmap] = useState(p.roadmap);
  const [msg, setMsg] = useState<string | null>(null);
  if (!admin) return <Notice tone="info">Settings are available to the project&apos;s owner and admins.</Notice>;
  async function save() {
    try {
      await api(`/api/creator/projects/${p.slug}`, { method: "PATCH", body: { name: f.name, tagline: f.tagline, description: f.description, links: { website: f.website, twitter: f.twitter, telegram: f.telegram, discord: f.discord, github: f.github, docs: f.docs }, roadmap } });
      setMsg("Saved."); reload();
    } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <Section title="Project settings" testId="settings-tab">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Name" /></Field>
        <Field label="Tagline"><input className={input} value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} aria-label="Tagline" /></Field>
        <div className="sm:col-span-2"><Field label="Description"><textarea rows={6} className={textarea} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} aria-label="Description" /></Field></div>
        {(["website", "docs", "twitter", "telegram", "discord", "github"] as const).map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><input className={input} value={f[k]} placeholder="https://" onChange={(e) => setF({ ...f, [k]: e.target.value })} aria-label={k} /></Field>)}
      </div>
      <h3 className="mt-4 mb-2 text-[14px] font-semibold">Roadmap</h3>
      {roadmap.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_120px_130px] gap-2 mb-2">
          <input className={`${input} !mt-0`} value={r.title} placeholder="Milestone" onChange={(e) => setRoadmap(roadmap.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} aria-label={`Roadmap item ${i + 1}`} />
          <input className={`${input} !mt-0`} value={r.target} placeholder="Q1 2027" onChange={(e) => setRoadmap(roadmap.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))} aria-label={`Roadmap target ${i + 1}`} />
          <select className={`${input} !mt-0`} value={r.status} onChange={(e) => setRoadmap(roadmap.map((x, j) => (j === i ? { ...x, status: e.target.value as typeof r.status } : x)))} aria-label={`Roadmap status ${i + 1}`}><option value="planned">Planned</option><option value="in_progress">In progress</option><option value="done">Done</option></select>
        </div>
      ))}
      <button type="button" className="text-[13px] text-brand" onClick={() => setRoadmap([...roadmap, { title: "", detail: "", target: "", status: "planned" }])}>+ Roadmap item</button>
      <div className="mt-4 flex items-center gap-3"><Button onClick={save} data-testid="save-settings">Save</Button>{msg && <span className="text-[13px] text-muted" data-testid="settings-msg">{msg}</span>}</div>
    </Section>
  );
}
