import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ganache from "ganache";
import { createPublicClient, createWalletClient, defineChain, encodeDeployData, getAddress, http, parseUnits, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import poolArtifact from "@/lib/creator/artifacts/CommunityPool.json";
import usdcArtifact from "@/lib/creator/artifacts/MockUSDC.json";
import { POOL_NETWORKS } from "@/lib/creator/networks";

/**
 * Creator Program, end to end against a local EVM standing in for Base
 * Sepolia (RPC_URL_BASE_SEPOLIA points at it). Uses the real server modules
 * and database: project → pool → wallet deployment → on-chain verification →
 * contributions → event indexing → live state → signed, contribution-weighted vote.
 */
const NET = POOL_NETWORKS.find((n) => n.id === "base-sepolia")!;
const keys = Array.from({ length: 5 }, () => generatePrivateKey());
const [creatorA, signer1A, signer2A, aliceA, bobA] = keys.map((k) => privateKeyToAccount(k));
const chain = defineChain({ id: 84532, name: "base-sepolia-local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1"] } } });
const session = (a: { address: Address }) => ({ address: a.address.toLowerCase(), chainType: "evm" as const, exp: Date.now() + 3600_000, iat: Date.now(), sid: "test" });
const server = ganache.server({ logging: { quiet: true }, chain: { hardfork: "shanghai", chainId: 84532 }, wallet: { accounts: keys.map((secretKey) => ({ secretKey, balance: "0x3635C9ADC5DEA00000" })) } });
let pub: ReturnType<typeof createPublicClient>;
const wallet = (a: typeof creatorA) => createWalletClient({ account: a, chain, transport: http(process.env.RPC_URL_BASE_SEPOLIA) });
const send = async (hash: Promise<Hex>) => pub.waitForTransactionReceipt({ hash: await hash });

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, () => r()));
  const port = (server as unknown as { address(): { port: number } }).address?.()?.port ?? Number((server as unknown as { _server?: { address(): { port: number } } })._server?.address().port);
  process.env.RPC_URL_BASE_SEPOLIA = `http://127.0.0.1:${port}`;
  pub = createPublicClient({ chain, transport: http(process.env.RPC_URL_BASE_SEPOLIA), pollingInterval: 20 });
  (await import("@/lib/treasury/db")).__useMemoryDb();
  // Put a test stablecoin at the real Base Sepolia USDC address, so pools use the same address as on the testnet.
  const tmp = await send(wallet(creatorA).deployContract({ abi: usdcArtifact.abi, bytecode: usdcArtifact.bytecode as Hex }));
  const code = await pub.getCode({ address: tmp.contractAddress! });
  await server.provider.request({ method: "evm_setAccountCode" as never, params: [NET.stable.address, code] as never });
  for (const who of [aliceA, bobA]) await send(wallet(who).writeContract({ address: NET.stable.address, abi: usdcArtifact.abi, functionName: "mint", args: [who.address, parseUnits("5000", 6)] }));
}, 120_000);
afterAll(async () => { await server.close(); });

describe("Creator Program (local chain as Base Sepolia)", { timeout: 120_000 }, () => {
  it("project → pool → verified deployment → contributions → indexed history → signed weighted vote", async () => {
    const store = await import("@/lib/creator/store");
    const pools = await import("@/lib/creator/pools");
    const gov = await import("@/lib/creator/governance");
    const { verifyAudit } = await import("@/lib/creator/audit");

    // Project with tokenomics; non-owners can't edit.
    const project = await store.createProject(session(creatorA) as never, {
      name: "Open Atlas", tagline: "A community map", category: "community", description: "x".repeat(120),
      links: { website: "https://example.org" },
      tokenomics: { symbol: "ATLAS", totalSupply: "1000000", chains: ["base"], allocations: [{ label: "Community", pct: 60, cliffMonths: 0, vestingMonths: 0 }, { label: "Team", pct: 40, cliffMonths: 12, vestingMonths: 36 }] },
    });
    expect(project.slug).toBe("open-atlas");
    await expect(store.updateProject(project, session(aliceA) as never, { tagline: "hijack" })).rejects.toThrow(/admin role/);

    // Pool definition: beneficiary = owner wallet; owner can't be a signer; mainnet is gated.
    const def = { kind: "development", name: "Build v1", objective: "Fund the first public version of the map.", network: "base-sepolia", goal: "1000",
      signers: [signer1A.address, signer2A.address], threshold: 2, deadline: new Date(Date.now() + 10 * 86400_000).toISOString(),
      milestones: [{ title: "Alpha", pct: 40 }, { title: "Launch", pct: 60 }], withdrawalConditions: "Released per milestone after 2 of 2 signer approvals.",
      risks: "The project may fail after funds are released; smart contracts can have bugs; test funds only on testnet.", rights: "Full refund if the goal isn't met; pro-rata refund of unreleased funds if cancelled." };
    await expect(pools.createPool(project, session(creatorA) as never, { ...def, signers: [creatorA.address, signer1A.address] })).rejects.toThrow(/can't be a signer/);
    await expect(pools.createPool(project, session(creatorA) as never, { ...def, network: "base" })).rejects.toThrow(/Mainnet community pools are disabled/);
    const pool = await pools.createPool(project, session(creatorA) as never, def);
    expect(pool.goalUnits).toBe("1000000000");

    // A deployment with different terms (goal 999) is rejected.
    const bad = await send(wallet(creatorA).sendTransaction({ data: encodeDeployData({ abi: poolArtifact.abi, bytecode: poolArtifact.bytecode as Hex, args: [NET.stable.address, getAddress(creatorA.address), [signer1A.address, signer2A.address], 2n, parseUnits("999", 6), BigInt(Math.floor(Date.parse(pool.deadline) / 1000)), [4000, 6000]] }) }));
    await expect(pools.confirmDeployment(project, pool, session(creatorA) as never, bad.transactionHash)).rejects.toThrow(/don't match/);

    // The real deployment, from the creator's wallet, with the exact published terms.
    const good = await send(wallet(creatorA).sendTransaction({ data: pools.expectedDeployData(pool) }));
    const deployed = await pools.confirmDeployment(project, pool, session(creatorA) as never, good.transactionHash);
    expect(deployed.contract).toBe(good.contractAddress!.toLowerCase());
    await expect(pools.confirmDeployment(project, deployed, session(creatorA) as never, good.transactionHash)).rejects.toThrow(/already deployed/);

    // Contributions straight to the contract (as a wallet would), then indexing and live state.
    const addr = deployed.contract as Address;
    for (const [who, amt] of [[aliceA, "700"], [bobA, "300"]] as const) {
      await send(wallet(who).writeContract({ address: NET.stable.address, abi: usdcArtifact.abi, functionName: "approve", args: [addr, parseUnits(amt, 6)] }));
      await send(wallet(who).writeContract({ address: addr, abi: poolArtifact.abi, functionName: "contribute", args: [parseUnits(amt, 6)] }));
    }
    const sync = await pools.syncPoolEvents(deployed);
    expect(sync.added).toBe(2);
    expect((await pools.syncPoolEvents(deployed)).added).toBe(0); // idempotent
    const st = await pools.readChainState(deployed);
    expect(st).toMatchObject({ state: "funded", totalRaisedUnits: "1000000000", contributors: 2, balanceUnits: "1000000000" });
    const history = await pools.poolEvents(deployed.id);
    expect(history.map((e) => e.kind)).toEqual(["Contributed", "Contributed"]);
    expect(await pools.contributionOf(deployed.id, aliceA.address)).toBe(parseUnits("700", 6));

    // One signer approves milestone 0 on-chain; indexing records the approval (no release yet at 1 of 2).
    await send(wallet(signer1A).writeContract({ address: addr, abi: poolArtifact.abi, functionName: "approveRelease", args: [0n] }));
    await pools.syncPoolEvents(deployed);
    expect((await pools.poolEvents(deployed.id))[0].kind).toBe("ReleaseApproved");

    // Contribution-weighted milestone vote: wallet-signed, verified, weighted by indexed contributions.
    const prop = await gov.createProposal(project, session(creatorA) as never, { kind: "milestone_approval", title: "Approve Alpha milestone", body: "The alpha is live at example.org — approve releasing milestone 1.", voting: "contribution_weighted", poolId: deployed.id, milestone: 0 });
    const issuedAt = new Date().toISOString();
    const msg = gov.voteMessage({ slug: project.slug, proposalId: prop.id, title: prop.title, choice: "For", voter: aliceA.address.toLowerCase(), issuedAt, host: "bajar.test" });
    await gov.castVote(project, prop, session(aliceA) as never, { choice: "For", issuedAt, signature: await aliceA.signMessage({ message: msg }) }, "bajar.test");
    await expect(gov.castVote(project, prop, session(aliceA) as never, { choice: "For", issuedAt, signature: await aliceA.signMessage({ message: msg }) }, "bajar.test")).rejects.toThrow(/already voted/);
    const forged = gov.voteMessage({ slug: project.slug, proposalId: prop.id, title: prop.title, choice: "Against", voter: bobA.address.toLowerCase(), issuedAt, host: "bajar.test" });
    await expect(gov.castVote(project, prop, session(bobA) as never, { choice: "Against", issuedAt, signature: await aliceA.signMessage({ message: forged }) }, "bajar.test")).rejects.toThrow(/doesn't match/);
    expect((await gov.getProposal(prop.id))!.tally).toEqual([{ choice: "For", weight: "700000000", votes: 1 }]);

    // Every action above is in the tamper-evident audit chain; editing a row breaks it.
    expect(await verifyAudit()).toMatchObject({ ok: true });
    const { q } = await import("@/lib/treasury/db");
    await q("update creator_audit set payload='{\"edited\":true}' where seq = (select min(seq) from creator_audit)");
    expect((await verifyAudit()).ok).toBe(false);
  });
});
