"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { useWallet } from "../wallet/WalletProvider";
import { Button, Notice } from "../ui/primitives";
import { api, approveCancel, approveRelease, contribute, deployPool, fmtUnits, pctOf, refund, refundableOf, toUnits } from "@/lib/creator/client";
import type { PoolNetwork } from "@/lib/creator/networks";
import { POOL_KINDS, type Milestone } from "@/lib/creator/model";
import { Addr, EnvBadge, NotInvestment, Progress, Section, StatusBadge, input } from "./shared";

interface PoolData {
  pool: { id: string; kind: string; name: string; objective: string; network: string; environment: "testnet" | "mainnet"; goal: string; goalUnits: string; beneficiary: string; signers: string[]; threshold: number; deadline: string; milestones: Milestone[]; withdrawalConditions: string; risks: string; rights: string; contract: string | null; deployTx: string | null; status: string };
  network: PoolNetwork; project: { slug: string; name: string; status: string; verification: { level: string }; compliance: string };
  role: string | null; viewer: string | null;
  chain: { state: string; totalRaisedUnits: string; totalReleasedUnits: string; contributors: number; nextMilestone: number; refundBaseUnits: string; balanceUnits: string; readAt: string } | null; chainError: string | null;
  events: { tx: string; kind: string; address: string | null; amountUnits: string | null; milestone: number | null; at: string | null; block: number }[];
  rules: string[]; deploy: { data: Hex; mainnet: { ok: boolean; reason?: string } } | null;
}

const EVENT_LABEL: Record<string, string> = { Contributed: "Contribution", ReleaseApproved: "Signer approved release", MilestoneReleased: "Milestone released", CancelApproved: "Signer approved cancel", Cancelled: "Pool cancelled", Refunded: "Refund" };

/** A community pool: published terms, live contract state and history, with wallet actions for contributors, signers and the creator. */
export function PoolPage({ id }: { id: string }) {
  const { wallet, session, evm, openModal } = useWallet();
  const [d, setD] = useState<PoolData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [refundable, setRefundable] = useState<bigint>(0n);
  const load = useCallback(() => api<PoolData>(`/api/creator/pools/${id}`).then((x) => { setD(x); setErr(null); }).catch((e) => setErr((e as Error).message)), [id]);
  useEffect(() => { void load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load, session]);

  const evmAddr = wallet?.chainType === "evm" ? wallet.address.toLowerCase() : null;
  const isSigner = !!(evmAddr && d?.pool.signers.includes(evmAddr));
  useEffect(() => {
    const p = evm();
    if (!p || !evmAddr || !d?.pool.contract || !d.chain || !["failed", "cancelled"].includes(d.chain.state)) { setRefundable(0n); return; }
    refundableOf(p, d.pool.contract, evmAddr).then(setRefundable).catch(() => setRefundable(0n));
  }, [d, evmAddr, evm]);

  if (err) return <Notice tone="down" className="my-10 max-w-xl mx-auto" title="Pool unavailable">{err}</Notice>;
  if (!d) return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
  const { pool, network: net, chain } = d;
  const kind = POOL_KINDS.find((k) => k.id === pool.kind);
  const raised = chain?.totalRaisedUnits ?? "0";

  async function run(label: string, fn: (p: NonNullable<ReturnType<typeof evm>>, from: string) => Promise<unknown>, done: string) {
    const p = evm();
    if (!p || !evmAddr) { setMsg({ tone: "err", text: "Connect an EVM wallet (e.g. MetaMask) to continue." }); return; }
    setBusy(label); setMsg(null);
    try { await fn(p, evmAddr); setMsg({ tone: "ok", text: done }); await load(); }
    catch (e) { setMsg({ tone: "err", text: (e as Error).message }); }
    setBusy(null);
  }

  return (
    <div className="mx-auto max-w-[1100px] space-y-4 pb-24" data-testid="pool-page">
      <header className="space-y-2 pt-1">
        <div className="text-[12px] text-faint"><Link href="/pools" className="hover:text-fg">Pools</Link> / <Link href={`/p/${d.project.slug}`} className="hover:text-fg">{d.project.name}</Link></div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-[28px] sm:text-[34px] font-semibold tracking-tight leading-tight">{pool.name}</h1>
          <StatusBadge status={chain?.state ?? (pool.contract ? "deployed" : "draft")} />
          <EnvBadge environment={pool.environment} />
        </div>
        <p className="text-[13.5px] text-muted">{kind?.label} · {kind?.purpose}</p>
      </header>

      {!pool.contract && <Notice tone="warn" title="Not deployed yet">These are the pool&apos;s proposed terms. Nobody can contribute until the creator deploys the escrow contract from their wallet.</Notice>}
      {d.chainError && <Notice tone="warn">{d.chainError}</Notice>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Section title="Funding objective" testId="objective"><p className="text-[14.5px] whitespace-pre-wrap">{pool.objective}</p></Section>

          <Section title="Progress" testId="progress">
            {chain ? (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <div><span className="text-[28px] font-semibold num" data-testid="raised">{fmtUnits(raised, net.stable.decimals)}</span> <span className="text-muted">of {pool.goal} {net.stable.symbol}</span></div>
                  <span className="num text-muted">{pctOf(raised, pool.goalUnits)}%</span>
                </div>
                <div className="mt-2"><Progress value={pctOf(raised, pool.goalUnits)} label="Funding progress" /></div>
                <dl className="mt-3 grid grid-cols-3 gap-3 text-[13px]">
                  <div><dt className="text-faint">Participants</dt><dd className="num font-semibold" data-testid="participants">{chain.contributors}</dd></div>
                  <div><dt className="text-faint">Released</dt><dd className="num font-semibold">{fmtUnits(chain.totalReleasedUnits, net.stable.decimals)}</dd></div>
                  <div><dt className="text-faint">In escrow</dt><dd className="num font-semibold">{fmtUnits(chain.balanceUnits, net.stable.decimals)}</dd></div>
                </dl>
                <p className="mt-2 text-[11.5px] text-faint">Read from the contract on {net.name} · {new Date(chain.readAt).toLocaleTimeString()}</p>
              </>
            ) : <p className="text-sm text-muted">{pool.contract ? "On-chain figures unavailable right now." : "Figures appear once the contract is deployed."}</p>}
          </Section>

          <Section title="Milestones & fund allocation" testId="milestones">
            <ol className="space-y-2">{pool.milestones.map((m, i) => {
              const released = chain ? i < chain.nextMilestone : false;
              return (
                <li key={i} className="flex items-center gap-3 rounded-xl bg-surface-2 px-3 py-2.5">
                  <span className={`h-6 w-6 rounded-full grid place-items-center text-[12px] font-semibold shrink-0 ${released ? "bg-brand-fill text-brand-ink" : "bg-surface text-faint"}`}>{released ? <CheckCircle2 size={14} /> : i + 1}</span>
                  <div className="min-w-0 flex-1"><div className="text-[14px] font-medium">{m.title}</div>{m.detail && <div className="text-[12.5px] text-muted">{m.detail}</div>}</div>
                  <span className="num text-[13px] font-semibold">{m.bps / 100}%</span>
                  {isSigner && chain?.state === "funded" && chain.nextMilestone === i && (
                    <Button size="sm" disabled={!!busy} onClick={() => run("approve", (p, from) => approveRelease(p, net, from, pool.contract!, i), `Approval recorded for milestone ${i + 1}.`)} data-testid={`approve-${i}`}>Approve release</Button>
                  )}
                </li>
              );
            })}</ol>
            <p className="mt-2 text-[12.5px] text-muted">Releases need {pool.threshold} of {pool.signers.length} signer approvals, in order. Funds go only to the creator&apos;s wallet <Addr a={pool.beneficiary} href={`${net.explorer.address}${pool.beneficiary}`} />.</p>
          </Section>

          <Section title="Transaction history" testId="history">
            {!d.events.length ? <p className="text-sm text-muted">No on-chain activity yet.</p> : (
              <table className="w-full text-[13px]"><tbody>{d.events.map((e) => (
                <tr key={`${e.tx}-${e.kind}-${e.block}`} className="border-t border-line first:border-0">
                  <td className="py-2">{EVENT_LABEL[e.kind] ?? e.kind}{e.milestone !== null ? ` #${e.milestone + 1}` : ""}</td>
                  <td className="py-2">{e.address ? <Addr a={e.address} /> : "—"}</td>
                  <td className="py-2 text-right num">{e.amountUnits ? `${fmtUnits(e.amountUnits, net.stable.decimals)} ${net.stable.symbol}` : ""}</td>
                  <td className="py-2 text-right"><a href={`${net.explorer.tx}${e.tx}`} target="_blank" rel="noopener noreferrer" className="text-faint hover:text-fg inline-flex items-center gap-1">{e.at ? new Date(e.at).toLocaleDateString() : `block ${e.block}`}<ExternalLink size={11} /></a></td>
                </tr>
              ))}</tbody></table>
            )}
            <p className="mt-2 text-[11.5px] text-faint">Indexed from the contract&apos;s own events.</p>
          </Section>

          <Section title="Risks & contributor rights" testId="risks">
            <h3 className="text-[13.5px] font-semibold flex items-center gap-1.5"><AlertTriangle size={14} className="text-warn" />Risks</h3>
            <p className="text-[13.5px] text-muted whitespace-pre-wrap mb-3">{pool.risks}</p>
            <h3 className="text-[13.5px] font-semibold">Your rights</h3>
            <p className="text-[13.5px] text-muted whitespace-pre-wrap mb-3">{pool.rights}</p>
            <h3 className="text-[13.5px] font-semibold">Withdrawal conditions</h3>
            <p className="text-[13.5px] text-muted whitespace-pre-wrap mb-3">{pool.withdrawalConditions}</p>
            <h3 className="text-[13.5px] font-semibold">What the contract enforces</h3>
            <ul className="mt-1 list-disc pl-5 text-[13px] text-muted space-y-0.5" data-testid="contract-rules">{d.rules.map((r) => <li key={r}>{r}</li>)}</ul>
          </Section>
        </div>

        <div className="space-y-4">
          <Section title={pool.contract ? "Participate" : "Deploy"} testId="actions">
            {!session || !wallet ? <Button className="w-full" onClick={openModal}>Connect wallet</Button> : wallet.chainType !== "evm" ? (
              <p className="text-[13px] text-muted">This pool runs on {net.name}. Connect an EVM wallet (MetaMask, Rabby, Coinbase Wallet…) to participate.</p>
            ) : !pool.contract ? (
              d.deploy ? (
                d.deploy.mainnet.ok || pool.environment === "testnet" ? (
                  <div className="space-y-2">
                    <p className="text-[13px] text-muted">Deploy the escrow from the creator wallet <Addr a={pool.beneficiary} />. The terms above are encoded into the contract and can&apos;t be changed later.</p>
                    {evmAddr !== pool.beneficiary && <p className="text-[12.5px] text-warn">Tip: deploy from the project owner&apos;s wallet.</p>}
                    <Button className="w-full" disabled={!!busy} data-testid="deploy-pool" onClick={() => run("deploy", async (p, from) => {
                      const r = await deployPool(p, net, from, d.deploy!.data);
                      await api(`/api/creator/pools/${pool.id}/deployment`, { method: "POST", body: { txHash: r.hash } });
                    }, "Deployed and verified on-chain.")}>{busy === "deploy" ? <><Loader2 size={15} className="animate-spin" />Confirm in your wallet…</> : "Deploy pool contract"}</Button>
                  </div>
                ) : <p className="text-[13px] text-muted">{d.deploy.mainnet.reason}</p>
              ) : <p className="text-[13px] text-muted">Waiting for the project to deploy this pool.</p>
            ) : chain?.state === "funding" ? (
              pool.environment === "mainnet" && d.project.compliance !== "approved" ? <p className="text-[13px] text-muted">Contributions are disabled until this project&apos;s compliance review is approved.</p> : (
                <div className="space-y-2">
                  <label className="block text-[13px] text-muted">Amount ({net.stable.symbol})<input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="25" aria-label="Contribution amount" data-testid="contribute-amount" /></label>
                  <Button className="w-full" disabled={!!busy || !amount} data-testid="contribute" onClick={() => run("contribute", (p, from) => contribute(p, net, from, pool.contract!, toUnits(amount, net.stable.decimals), (s) => setMsg({ tone: "ok", text: s })), "Contribution confirmed on-chain.")}>
                    {busy === "contribute" ? <><Loader2 size={15} className="animate-spin" />Confirm in your wallet…</> : "Contribute"}
                  </Button>
                  {pool.environment === "testnet" && <p className="text-[12px] text-faint">Test USDC is free from Circle&apos;s faucet (faucet.circle.com, Base Sepolia).</p>}
                  <NotInvestment />
                </div>
              )
            ) : refundable > 0n ? (
              <Button className="w-full" disabled={!!busy} data-testid="refund" onClick={() => run("refund", (p, from) => refund(p, net, from, pool.contract!), "Refund sent to your wallet.")}>Reclaim {fmtUnits(refundable, net.stable.decimals)} {net.stable.symbol}</Button>
            ) : <p className="text-[13px] text-muted">{chain ? `This pool is ${chain.state}.` : "Status unavailable."}</p>}
            {isSigner && chain && (chain.state === "funding" || chain.state === "funded") && (
              <button className="mt-3 text-[12.5px] text-down hover:underline" disabled={!!busy} onClick={() => { if (confirm("Approve cancelling this pool? At the threshold, unreleased funds become refundable to contributors.")) void run("cancel", (p, from) => approveCancel(p, net, from, pool.contract!), "Cancellation approval recorded."); }} data-testid="approve-cancel">Signer: approve cancellation</button>
            )}
            {msg && <div className={`mt-3 rounded-xl px-3 py-2 text-[13px] ${msg.tone === "ok" ? "bg-brand-soft text-fg" : "bg-down/10 text-down"}`} data-testid="pool-msg">{msg.text}</div>}
          </Section>

          <Section title="Contract" testId="contract">
            <dl className="space-y-2 text-[13px]">
              <div className="flex justify-between gap-2"><dt className="text-faint">Network</dt><dd>{net.name}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-faint">Address</dt><dd>{pool.contract ? <Addr a={pool.contract} href={`${net.explorer.address}${pool.contract}`} /> : "Not deployed"}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-faint">Token</dt><dd><Addr a={net.stable.address} href={`${net.explorer.address}${net.stable.address}`} /> ({net.stable.symbol})</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-faint">Deadline</dt><dd>{new Date(pool.deadline).toLocaleString()}</dd></div>
              <div><dt className="text-faint">Signers ({pool.threshold} of {pool.signers.length})</dt><dd className="mt-1 space-y-0.5">{pool.signers.map((s) => <div key={s}><Addr a={s} href={`${net.explorer.address}${s}`} /></div>)}</dd></div>
            </dl>
            <p className="mt-3 text-[11.5px] text-faint">Source: <a href="https://github.com/angeltimilsina/sharebajar/blob/claude/sharebajar-crypto-marketplace-sf5x88/contracts/CommunityPool.sol" className="underline" target="_blank" rel="noopener noreferrer">CommunityPool.sol</a>. Not yet independently audited.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
