import { afterAll, beforeEach, describe, expect, it } from "vitest";
import ganache from "ganache";
import { createPublicClient, createWalletClient, defineChain, http, getContract, parseUnits, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import pool from "@/lib/creator/artifacts/CommunityPool.json";
import usdc from "@/lib/creator/artifacts/MockUSDC.json";

/**
 * CommunityPool escrow, tested on an in-process EVM (Ganache, Shanghai rules).
 * Every money-moving rule is exercised: hard cap, deadline refunds, M-of-N
 * milestone releases in order, cancellation with pro-rata refunds, and that
 * neither the creator nor a non-signer can take funds.
 */
const U = (n: number) => parseUnits(String(n), 6);
const servers: { close(): Promise<void> }[] = [];

async function setup(opts: { goal?: number; threshold?: number; bps?: number[]; signers?: number } = {}) {
  // Local keys sign transactions (like a real wallet); the test chain only sees raw signed transactions.
  const keys = Array.from({ length: 8 }, () => generatePrivateKey());
  const server = ganache.server({ logging: { quiet: true }, chain: { hardfork: "shanghai", chainId: 1337 }, wallet: { accounts: keys.map((secretKey) => ({ secretKey, balance: "0x3635C9ADC5DEA00000" })) } });
  await new Promise<void>((r) => server.listen(0, () => r()));
  servers.push(server);
  const provider = server.provider;
  const port = (server as unknown as { address(): { port: number } }).address().port;
  const chain = defineChain({ id: 1337, name: "test", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [`http://127.0.0.1:${port}`] } } });
  const transport = http(`http://127.0.0.1:${port}`);
  const pub = createPublicClient({ transport, chain, pollingInterval: 10 });
  const accts = keys.map((k) => privateKeyToAccount(k));
  const accounts = accts.map((a) => a.address) as Address[];
  const [deployer, creator, s1, s2, s3, alice, bob, mallory] = accounts;
  const wallet = (a: Address) => createWalletClient({ account: accts[accounts.indexOf(a)], transport, chain });
  const deploy = async (abi: unknown[], bytecode: string, args: unknown[] = []) => {
    const hash = await wallet(deployer).deployContract({ abi, bytecode: bytecode as Hex, args });
    const r = await pub.waitForTransactionReceipt({ hash });
    return r.contractAddress!;
  };
  const time = async (seconds: number) => { await provider.request({ method: "evm_increaseTime" as never, params: [seconds] as never }); await provider.request({ method: "evm_mine" as never, params: [] as never }); };
  const now = async () => Number((await pub.getBlock()).timestamp);

  const usdcAddr = await deploy(usdc.abi, usdc.bytecode);
  const signers = [s1, s2, s3].slice(0, opts.signers ?? 3);
  const deadline = BigInt((await now()) + 7 * 86400);
  const poolAddr = await deploy(pool.abi, pool.bytecode, [usdcAddr, creator, signers, BigInt(opts.threshold ?? 2), U(opts.goal ?? 1000), deadline, opts.bps ?? [4000, 6000]]);

  const as = (who: Address) => ({
    pool: getContract({ address: poolAddr, abi: pool.abi, client: { public: pub, wallet: wallet(who) } }),
    usdc: getContract({ address: usdcAddr, abi: usdc.abi, client: { public: pub, wallet: wallet(who) } }),
  });
  const send = async (p: Promise<Hex>) => pub.waitForTransactionReceipt({ hash: await p });
  const read = (fn: string, args: unknown[] = []) => pub.readContract({ address: poolAddr, abi: pool.abi, functionName: fn, args }) as Promise<never>;
  const bal = (who: Address) => pub.readContract({ address: usdcAddr, abi: usdc.abi, functionName: "balanceOf", args: [who] }) as Promise<bigint>;
  for (const who of [alice, bob, mallory]) {
    await send(as(who).usdc.write.mint([who, U(10_000)]));
    await send(as(who).usdc.write.approve([poolAddr, U(10_000)]));
  }
  const contribute = (who: Address, n: number) => send(as(who).pool.write.contribute([U(n)]));
  const approve = (who: Address, m: number) => send(as(who).pool.write.approveRelease([BigInt(m)]));
  const cancel = (who: Address) => send(as(who).pool.write.approveCancel());
  const refund = (who: Address) => send(as(who).pool.write.refund());
  return { pub, accounts: { deployer, creator, s1, s2, s3, alice, bob, mallory }, poolAddr, deploy, time, read, bal, contribute, approve, cancel, refund };
}

const reverts = async (p: Promise<unknown>, reason: string) => {
  await expect(p).rejects.toThrow(new RegExp(reason));
};

afterAll(async () => { await Promise.all(servers.map((s) => s.close())); });

describe("CommunityPool escrow", { timeout: 60_000 }, () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => { t = await setup(); }, 60_000);

  it("rejects unsafe configurations at deployment", async () => {
    const { creator, s1, s2 } = t.accounts;
    const args = (signers: Address[], threshold: number, bps: number[]) => [t.poolAddr, creator, signers, BigInt(threshold), U(100), BigInt(Math.floor(Date.now() / 1000) + 86400 * 30), bps];
    await reverts(t.deploy(pool.abi, pool.bytecode, args([s1, creator], 1, [10000])), "beneficiary can't sign");
    await reverts(t.deploy(pool.abi, pool.bytecode, args([s1, s1], 1, [10000])), "duplicate signer");
    await reverts(t.deploy(pool.abi, pool.bytecode, args([s1, s2], 3, [10000])), "threshold");
    await reverts(t.deploy(pool.abi, pool.bytecode, args([s1, s2], 2, [5000, 4000])), "milestones must total 100%");
  });

  it("accepts contributions up to the goal, counts contributors, and refuses more", async () => {
    const { alice, bob } = t.accounts;
    await t.contribute(alice, 600);
    await t.contribute(alice, 100);
    await reverts(t.contribute(bob, 301), "exceeds goal");
    await t.contribute(bob, 300);
    expect(await t.read("totalRaised")).toBe(U(1000));
    expect(await t.read("contributorCount")).toBe(2n);
    expect(await t.read("state")).toBe(1); // Funded
    await reverts(t.contribute(bob, 1), "not funding");
  });

  it("releases milestones only in order and only at the signer threshold", async () => {
    const { alice, creator, s1, s2, s3, mallory } = t.accounts;
    await t.contribute(alice, 1000);
    await reverts(t.approve(mallory, 0), "not signer");
    await reverts(t.approve(creator, 0), "not signer");
    await reverts(t.approve(s1, 1), "out of order");
    await t.approve(s1, 0);
    await reverts(t.approve(s1, 0), "already approved");
    expect(await t.bal(creator)).toBe(0n); // 1 of 2: nothing moves
    await t.approve(s2, 0);
    expect(await t.bal(creator)).toBe(U(400)); // milestone 0 = 40%
    await t.approve(s3, 1);
    await t.approve(s1, 1);
    expect(await t.bal(creator)).toBe(U(1000));
    expect(await t.read("state")).toBe(4); // Completed
    expect(await t.bal(t.poolAddr)).toBe(0n);
  });

  it("refunds every contributor in full when the goal isn't met by the deadline", async () => {
    const { alice, bob, s1, mallory } = t.accounts;
    await t.contribute(alice, 200);
    await t.contribute(bob, 300);
    await reverts(t.refund(alice), "nothing to refund"); // still funding
    await t.time(8 * 86400);
    expect(await t.read("state")).toBe(2); // Failed
    await reverts(t.approve(s1, 0), "not funded");
    await reverts(t.contribute(alice, 1), "not funding");
    const before = await t.bal(alice);
    await t.refund(alice);
    expect((await t.bal(alice)) - before).toBe(U(200));
    await reverts(t.refund(alice), "nothing to refund"); // no double refund
    await reverts(t.refund(mallory), "nothing to refund");
    await t.refund(bob);
    expect(await t.bal(t.poolAddr)).toBe(0n);
  });

  it("cancellation returns unreleased funds pro-rata", async () => {
    const { alice, bob, s1, s2, creator } = t.accounts;
    await t.contribute(alice, 750);
    await t.contribute(bob, 250);
    await t.approve(s1, 0);
    await t.approve(s2, 0); // 400 released to the creator
    await t.cancel(s1);
    expect(await t.read("cancelled")).toBe(false);
    await t.cancel(s2);
    expect(await t.read("state")).toBe(3); // Cancelled
    expect(await t.read("refundBase")).toBe(U(600));
    const a0 = await t.bal(alice), b0 = await t.bal(bob);
    await t.refund(alice);
    await t.refund(bob);
    expect((await t.bal(alice)) - a0).toBe(U(450)); // 75% of 600
    expect((await t.bal(bob)) - b0).toBe(U(150));  // 25% of 600
    expect(await t.bal(creator)).toBe(U(400));
    await reverts(t.approve(s1, 1), "not funded");
  });

  it("works with a single signer (testnet setups) and exposes its terms", async () => {
    const one = await setup({ signers: 1, threshold: 1, goal: 100, bps: [10000] });
    await one.contribute(one.accounts.alice, 100);
    await one.approve(one.accounts.s1, 0);
    expect(await one.bal(one.accounts.creator)).toBe(U(100));
    expect(await one.read("signers")).toEqual([one.accounts.s1]);
    expect(await one.read("milestoneBps")).toEqual([10000]);
  }, 60_000);
});
