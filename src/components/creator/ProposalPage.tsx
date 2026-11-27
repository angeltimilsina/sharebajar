"use client";
import { useCallback, useEffect, useState } from "react";
import { useWallet } from "../wallet/WalletProvider";
import { Button, Notice } from "../ui/primitives";
import { api } from "@/lib/creator/client";
import { Addr, Section, textarea } from "./shared";

interface Data {
  proposal: { id: string; title: string; body: string; kind: string; voting: string; options: string[]; open: boolean; endsAt: string; milestone: number | null; poolId: string | null; tally: { choice: string; weight: string; votes: number }[] };
  votes: { voter: string; choice: string; weight: string; message: string; signature: string; at: string }[];
  comments: { id: string; author: string; body: string; at: string }[];
}

/** A governance proposal: tally, wallet-signed voting (every vote is published with its signature), and discussion. */
export function ProposalPage({ id }: { id: string }) {
  const { session, openModal, signMessage, wallet } = useWallet();
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Data>(`/api/creator/proposals/${id}`).then(setD).catch((e) => setMsg((e as Error).message)), [id]);
  useEffect(() => { void load(); }, [load]);
  if (!d) return msg ? <Notice tone="down" className="my-10 max-w-xl mx-auto">{msg}</Notice> : <div className="py-16 text-center text-sm text-muted">Loading…</div>;
  const p = d.proposal;
  const total = p.tally.reduce((s, t) => s + BigInt(t.weight), 0n);
  const mine = wallet ? d.votes.find((v) => v.voter.toLowerCase() === wallet.address.toLowerCase()) : undefined;

  async function vote(choice: string) {
    if (!session) { openModal(); return; }
    setBusy(true); setMsg(null);
    try {
      const c = await api<{ message: string; issuedAt: string }>(`/api/creator/proposals/${id}/vote?choice=${encodeURIComponent(choice)}`);
      const signature = await signMessage(c.message);
      await api(`/api/creator/proposals/${id}/vote`, { method: "POST", body: { choice, issuedAt: c.issuedAt, signature } });
      await load();
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  async function post() {
    try { await api(`/api/creator/proposals/${id}/comments`, { method: "POST", body: { body: comment } }); setComment(""); await load(); } catch (e) { setMsg((e as Error).message); }
  }

  return (
    <div className="mx-auto max-w-[900px] space-y-4 pb-24" data-testid="proposal-page">
      <header className="pt-1">
        <p className="text-[12px] text-faint capitalize">{p.kind.replace("_", " ")} · {p.voting === "one_member_one_vote" ? "one member, one vote" : "weighted by pool contribution"} · {p.open ? `closes ${new Date(p.endsAt).toLocaleString()}` : "closed"}</p>
        <h1 className="text-[28px] font-semibold tracking-tight leading-tight">{p.title}</h1>
      </header>
      {p.kind !== "general" && <Notice tone="info">Advisory vote: funds move only when the pool&apos;s signers approve on-chain.</Notice>}
      <Section title="Proposal"><p className="text-[14.5px] whitespace-pre-wrap">{p.body}</p></Section>
      <Section title="Vote" testId="vote">
        <div className="space-y-2">{p.options.map((o) => {
          const t = p.tally.find((x) => x.choice === o);
          const pct = total ? Number((BigInt(t?.weight ?? "0") * 10000n) / total) / 100 : 0;
          return (
            <div key={o} className="rounded-xl bg-surface-2 px-3 py-2.5">
              <div className="flex items-center gap-2"><span className="font-medium flex-1">{o}</span><span className="num text-[13px] text-muted">{t?.votes ?? 0} votes · {pct}%</span>
                {p.open && !mine && <Button size="sm" disabled={busy} onClick={() => vote(o)} data-testid={`vote-${o}`}>Vote</Button>}</div>
              <div className="mt-1.5 h-1.5 rounded-full bg-surface overflow-hidden"><div className="h-full bg-[var(--brand-fill)]" style={{ width: `${pct}%` }} /></div>
            </div>
          );
        })}</div>
        {mine && <p className="mt-2 text-[13px] text-brand" data-testid="voted">You voted “{mine.choice}”.</p>}
        <p className="mt-2 text-[12px] text-faint">Voting signs a message in your wallet — no transaction, no fees.</p>
        {msg && <p className="mt-2 text-[13px] text-down" data-testid="vote-error">{msg}</p>}
      </Section>
      <Section title={`Voting record (${d.votes.length})`} testId="vote-record">
        {!d.votes.length ? <p className="text-sm text-muted">No votes yet.</p> : (
          <ul className="divide-y divide-[var(--border)] text-[13px]">{d.votes.map((v) => (
            <li key={v.voter} className="py-2"><div className="flex gap-2"><Addr a={v.voter} /><span className="flex-1">{v.choice}</span><span className="num text-faint">weight {v.weight}</span></div>
              <details className="text-[11.5px] text-faint"><summary className="cursor-pointer">Signed message</summary><pre className="whitespace-pre-wrap break-all mt-1">{v.message}</pre><div className="break-all">sig {v.signature}</div></details></li>
          ))}</ul>
        )}
      </Section>
      <Section title="Discussion">
        <ul className="space-y-2 mb-3">{d.comments.map((c) => <li key={c.id} className="text-[13.5px]"><Addr a={c.author} /> <span className="text-faint text-[11.5px]">{new Date(c.at).toLocaleString()}</span><p className="whitespace-pre-wrap">{c.body}</p></li>)}</ul>
        {session && <><textarea rows={2} className={textarea} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Members can comment" aria-label="Comment" /><Button size="sm" className="mt-2" onClick={post}>Comment</Button></>}
      </Section>
    </div>
  );
}
