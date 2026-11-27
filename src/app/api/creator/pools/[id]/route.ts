import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject, norm, roleOf } from "@/lib/creator/store";
import { expectedDeployData, getPool, mainnetAllowed, poolEvents, readChainState, syncPoolEvents } from "@/lib/creator/pools";
import { contractRules } from "@/lib/creator/model";
import { poolNetwork } from "@/lib/creator/networks";
import { cached } from "@/lib/server/cache";
import { handle } from "@/lib/creator/http";

/**
 * A pool with its published terms, live contract state (read from the chain)
 * and indexed transaction history. If the chain is unreachable, `chain` is
 * null with the reason — nothing is estimated.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const pool = await getPool(id);
    if (!pool) throw new CreatorError(404, "Pool not found.");
    const project = (await getProject(pool.projectId))!;
    const s = await currentSession().catch(() => null);
    const role = s ? await roleOf(project.id, norm(s)) : null;
    if (!pool.contract && !role) throw new CreatorError(404, "Pool not found.");
    let chain = null, chainError: string | null = null;
    if (pool.contract) {
      try {
        await cached(`creator:sync:${pool.id}`, "chain", { ttlMs: 15_000 }, () => syncPoolEvents(pool));
        chain = (await cached(`creator:state:${pool.id}`, "chain", { ttlMs: 10_000 }, () => readChainState(pool))).data;
      } catch (e) { chainError = "The pool's network is unreachable right now; on-chain figures are unavailable."; void e; }
    }
    return {
      pool, network: poolNetwork(pool.network), project: { slug: project.slug, name: project.name, status: project.status, verification: project.verification, compliance: project.compliance.status },
      role, viewer: s ? norm(s) : null, chain, chainError, events: await poolEvents(pool.id), rules: contractRules(pool),
      deploy: !pool.contract && role && (role === "owner" || role === "admin") ? { data: expectedDeployData(pool), mainnet: mainnetAllowed(project) } : null,
    };
  });
}
