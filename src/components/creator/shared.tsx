"use client";
import type { ReactNode } from "react";
import clsx from "clsx";
import { BadgeCheck, Clock, FlaskConical, ShieldAlert } from "lucide-react";
import { shortAddress } from "@/lib/format";

/** Small shared pieces for Creator Program screens (built on the BAJAR design system). */

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    draft: ["Draft", "bg-surface-2 text-muted"], in_review: ["In review", "bg-warn/15 text-warn"], verified: ["Verified", "bg-brand-soft text-brand"],
    rejected: ["Changes needed", "bg-down/12 text-down"], launched: ["Launched", "bg-brand-soft text-brand"],
    funding: ["Funding", "bg-brand-soft text-brand"], funded: ["Funded", "bg-brand-soft text-brand"], failed: ["Goal not met · refunds open", "bg-down/12 text-down"],
    cancelled: ["Cancelled · refunds open", "bg-down/12 text-down"], completed: ["Completed", "bg-surface-2 text-fg"], deployed: ["Deployed", "bg-surface-2 text-fg"],
  };
  const [label, cls] = map[status] ?? [status, "bg-surface-2 text-muted"];
  return <span className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold", cls)} data-testid="status-badge">{status === "verified" || status === "launched" ? <BadgeCheck size={13} /> : status === "in_review" ? <Clock size={13} /> : null}{label}</span>;
}

export function EnvBadge({ environment }: { environment: "testnet" | "mainnet" }) {
  return environment === "testnet"
    ? <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 text-warn px-2.5 py-0.5 text-[12px] font-semibold" data-testid="env-testnet"><FlaskConical size={12} />Testnet · test funds only</span>
    : <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-[12px] font-semibold">Mainnet</span>;
}

export function Addr({ a, href }: { a: string; href?: string }) {
  const inner = <span className="num" title={a}>{shortAddress(a, 6, 4)}</span>;
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline">{inner}</a> : inner;
}

export function Section({ title, action, children, testId }: { title: ReactNode; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-[22px] bg-surface border border-line p-4 sm:p-5" data-testid={testId}>
      <div className="flex items-center justify-between gap-3 mb-3"><h2 className="text-[17px] font-semibold">{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block text-[13px] font-medium text-muted">{label}{children}{hint && <span className="block mt-1 text-[12px] font-normal text-faint">{hint}</span>}</label>;
}
export const input = "mt-1 w-full h-11 rounded-xl bg-surface-2 px-3 text-[16px] sm:text-[14px] text-fg outline-none focus:ring-2 focus:ring-[var(--brand-fill)]";
export const textarea = "mt-1 w-full rounded-xl bg-surface-2 px-3 py-2.5 text-[16px] sm:text-[14px] text-fg outline-none focus:ring-2 focus:ring-[var(--brand-fill)]";

export function Progress({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div>
      <div className="h-2 rounded-full bg-surface-2 overflow-hidden" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Progress"}>
        <div className="h-full bg-[var(--brand-fill)]" style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function NotInvestment() {
  return (
    <p className="flex gap-2 text-[12.5px] text-muted leading-relaxed" data-testid="not-investment"><ShieldAlert size={15} className="shrink-0 mt-0.5 text-warn" />
      Contributions support a project&apos;s stated purpose. They are not investments, carry no promise of returns, and may be lost if the project fails after funds are released.
    </p>
  );
}

/** Allocation donut (pure SVG, accessible table fallback). */
export function AllocationChart({ allocations }: { allocations: { label: string; pct: number }[] }) {
  const colors = ["var(--series-1)", "var(--series-3)", "var(--series-2)", "var(--series-7)", "var(--series-6)", "var(--series-5)", "var(--series-4)", "var(--series-8)"];
  let acc = 0;
  const r = 40, c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <svg viewBox="0 0 100 100" className="h-40 w-40 -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="16" />
        {allocations.map((a, i) => { const len = (a.pct / 100) * c; const el = <circle key={a.label} cx="50" cy="50" r={r} fill="none" stroke={colors[i % colors.length]} strokeWidth="16" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} />; acc += len; return el; })}
      </svg>
      <table className="text-[13.5px]"><tbody>{allocations.map((a, i) => (
        <tr key={a.label}><td className="pr-2"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: colors[i % colors.length] }} /></td><td className="pr-4">{a.label}</td><td className="num font-medium text-right">{a.pct}%</td></tr>
      ))}</tbody></table>
    </div>
  );
}
