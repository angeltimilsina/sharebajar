import { describe, expect, it } from "vitest";
import { contractRules, slugify, unlockSchedule, validatePool, validateProject, validateTokenomics, ValidationError } from "@/lib/creator/model";
import { POOL_NETWORKS, poolNetwork } from "@/lib/creator/networks";

const owner = "0x1111111111111111111111111111111111111111";
const s1 = "0x2222222222222222222222222222222222222222", s2 = "0x3333333333333333333333333333333333333333";
const pool = (o: Record<string, unknown> = {}) => ({
  kind: "development", name: "Build", objective: "Fund the first public version of the project.", network: "base-sepolia", goal: "1000.5",
  signers: [s1, s2], threshold: 2, deadline: new Date(Date.now() + 30 * 86400_000).toISOString(),
  milestones: [{ title: "A", pct: 40 }, { title: "B", pct: 60 }], withdrawalConditions: "Per milestone.",
  risks: "The project can fail after funds are released and contracts can have bugs.", rights: "Refunds if the goal isn't met.", ...o,
});

describe("creator model", () => {
  it("validates projects and links", () => {
    expect(validateProject({ name: "Open Atlas", links: { website: "https://example.org" } }).links.website).toBe("https://example.org/");
    expect(() => validateProject({ name: "A" })).toThrow(ValidationError);
    expect(() => validateProject({ name: "Atlas", links: { website: "http://insecure.example" } })).toThrow(/https/);
    expect(() => validateProject({ name: "Atlas", links: { website: "javascript:alert(1)" } })).toThrow(/https/);
    expect(slugify("Open Atlas — Map!")).toBe("open-atlas-map");
  });

  it("requires allocations to total 100% with sane vesting", () => {
    const t = validateTokenomics({ symbol: "atlas", totalSupply: "1,000,000", chains: ["base", "dogechain"], allocations: [{ label: "Community", pct: 60 }, { label: "Team", pct: 40, cliffMonths: 12, vestingMonths: 36 }] });
    expect(t).toMatchObject({ symbol: "ATLAS", totalSupply: "1000000", chains: ["base"] });
    expect(() => validateTokenomics({ symbol: "X", totalSupply: "10", allocations: [{ label: "A", pct: 50 }] })).toThrow(/total 100%/);
    expect(() => validateTokenomics({ symbol: "X", totalSupply: "10", allocations: [{ label: "A", pct: 100, cliffMonths: 500 }] })).toThrow(/cliff/);
    expect(validateTokenomics({})).toEqual({ symbol: "", totalSupply: "", chains: [], allocations: [] });
  });

  it("computes cliff + linear unlocks", () => {
    const s = unlockSchedule({ label: "Team", pct: 20, cliffMonths: 12, vestingMonths: 24 });
    expect(s[11]).toBe(0);
    expect(s[24]).toBe(50);
    expect(s[36]).toBe(100);
    expect(unlockSchedule({ label: "C", pct: 1, cliffMonths: 0, vestingMonths: 0 })[0]).toBe(100);
  });

  it("validates pools: goal units, signers, milestones, risks, deadline", () => {
    const v = validatePool(pool(), { beneficiary: owner });
    expect(v.goalUnits).toBe(1_000_500_000n);
    expect(v.milestones.map((m) => m.bps)).toEqual([4000, 6000]);
    expect(() => validatePool(pool({ signers: [owner, s1] }), { beneficiary: owner })).toThrow(/can't be a signer/);
    expect(() => validatePool(pool({ threshold: 3 }), { beneficiary: owner })).toThrow(/between 1 and 2/);
    expect(() => validatePool(pool({ milestones: [{ title: "A", pct: 50 }] }), { beneficiary: owner })).toThrow(/100%/);
    expect(() => validatePool(pool({ risks: "none" }), { beneficiary: owner })).toThrow(/risks/);
    expect(() => validatePool(pool({ deadline: new Date(Date.now() + 3600_000).toISOString() }), { beneficiary: owner })).toThrow(/Deadline/);
    expect(() => validatePool(pool({ goal: "-5" }), { beneficiary: owner })).toThrow(/Goal/);
    expect(() => validatePool(pool(), { beneficiary: "So1anaAddressxxxxxxxxxxxxxxxxxxxxxxxxx" })).toThrow(/EVM wallet/);
  });

  it("holds mainnet pools to stricter rules", () => {
    expect(() => validatePool(pool({ network: "base", signers: [s1], threshold: 1 }), { beneficiary: owner })).toThrow(/at least 2 signers/);
    expect(poolNetwork("base")?.environment).toBe("mainnet");
    expect(POOL_NETWORKS.filter((n) => n.environment === "testnet").map((n) => n.id)).toEqual(["base-sepolia"]);
  });

  it("always states refund rules and that contributions aren't investments", () => {
    const rules = contractRules({ threshold: 2, signers: [s1, s2], goal: "1000", deadline: new Date().toISOString() });
    expect(rules.join(" ")).toMatch(/not investments/);
    expect(rules.join(" ")).toMatch(/reclaim their full contribution/);
  });
});
