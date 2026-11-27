"use client";
import { Plus, Trash2 } from "lucide-react";
import type { Allocation, Tokenomics } from "@/lib/creator/model";
import { unlockSchedule } from "@/lib/creator/model";
import { AllocationChart, Field, input } from "./shared";

/** Edits symbol, supply, chains and allocations with cliff/vesting; shows the 100% check and an unlock preview. */
export function TokenomicsEditor({ value, onChange }: { value: Tokenomics; onChange: (t: Tokenomics) => void }) {
  const set = (patch: Partial<Tokenomics>) => onChange({ ...value, ...patch });
  const setA = (i: number, patch: Partial<Allocation>) => set({ allocations: value.allocations.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const total = Math.round(value.allocations.reduce((s, a) => s + (Number(a.pct) || 0), 0) * 100) / 100;
  return (
    <div className="space-y-4" data-testid="tokenomics-editor">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Token symbol"><input className={input} value={value.symbol} maxLength={16} onChange={(e) => set({ symbol: e.target.value.toUpperCase() })} aria-label="Token symbol" placeholder="e.g. ATLAS" /></Field>
        <Field label="Total supply"><input className={input} inputMode="numeric" value={value.totalSupply} onChange={(e) => set({ totalSupply: e.target.value.replace(/[^\d]/g, "") })} aria-label="Total supply" placeholder="1000000000" /></Field>
        <Field label="Chains">
          <div className="mt-1 flex flex-wrap gap-1.5">{["solana", "ethereum", "base", "bsc"].map((c) => (
            <button key={c} type="button" onClick={() => set({ chains: value.chains.includes(c) ? value.chains.filter((x) => x !== c) : [...value.chains, c] })} aria-pressed={value.chains.includes(c)}
              className={`h-9 px-3 rounded-full text-[13px] font-medium capitalize ${value.chains.includes(c) ? "bg-brand-fill text-brand-ink" : "bg-surface-2 text-muted"}`}>{c === "bsc" ? "BNB" : c}</button>
          ))}</div>
        </Field>
      </div>
      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(0,1fr)_72px_72px_72px_36px] gap-2 text-[12px] text-faint px-1"><span>Allocation</span><span>%</span><span>Cliff (mo)</span><span>Vest (mo)</span><span /></div>
        {value.allocations.map((a, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_72px_72px_72px_36px] gap-2" data-testid="allocation-row">
            <input className={`${input} !mt-0`} value={a.label} onChange={(e) => setA(i, { label: e.target.value })} aria-label="Allocation label" placeholder="Community" />
            <input className={`${input} !mt-0`} inputMode="decimal" value={a.pct || ""} onChange={(e) => setA(i, { pct: Number(e.target.value) })} aria-label="Allocation percent" />
            <input className={`${input} !mt-0`} inputMode="numeric" value={a.cliffMonths} onChange={(e) => setA(i, { cliffMonths: Number(e.target.value) || 0 })} aria-label="Cliff months" />
            <input className={`${input} !mt-0`} inputMode="numeric" value={a.vestingMonths} onChange={(e) => setA(i, { vestingMonths: Number(e.target.value) || 0 })} aria-label="Vesting months" />
            <button type="button" onClick={() => set({ allocations: value.allocations.filter((_, j) => j !== i) })} aria-label="Remove allocation" className="h-11 grid place-items-center text-muted hover:text-down"><Trash2 size={16} /></button>
          </div>
        ))}
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => set({ allocations: [...value.allocations, { label: "", pct: 0, cliffMonths: 0, vestingMonths: 0 }] })} className="inline-flex items-center gap-1 text-[13px] text-brand" data-testid="add-allocation"><Plus size={14} />Add allocation</button>
          <span className={`text-[13px] num font-semibold ${total === 100 ? "text-brand" : "text-warn"}`} data-testid="allocation-total">Total {total}%{total !== 100 && " · must be 100%"}</span>
        </div>
      </div>
      {value.allocations.length > 0 && total === 100 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <AllocationChart allocations={value.allocations.filter((a) => a.label)} />
          <div className="text-[12.5px] text-muted space-y-1">
            <div className="font-medium text-fg">Unlocked at month 12 / 24 / 48</div>
            {value.allocations.filter((a) => a.label).map((a) => { const s = unlockSchedule(a); return <div key={a.label} className="flex justify-between gap-3"><span>{a.label}</span><span className="num">{Math.round(s[12])}% · {Math.round(s[24])}% · {Math.round(s[48])}%</span></div>; })}
            <p className="pt-1 text-faint">A disclosure of the plan. On-chain enforcement depends on the contracts the project uses.</p>
          </div>
        </div>
      )}
    </div>
  );
}
