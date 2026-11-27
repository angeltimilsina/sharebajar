import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject } from "@/lib/creator/store";
import { confirmDeployment, getPool } from "@/lib/creator/pools";
import { body, handle } from "@/lib/creator/http";

/** Admins+: after deploying from their wallet, link the contract (verified byte-for-byte on-chain). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const pool = await getPool(id);
    if (!pool) throw new CreatorError(404, "Pool not found.");
    const project = (await getProject(pool.projectId))!;
    return { pool: await confirmDeployment(project, pool, s, String((await body(req)).txHash ?? "")) };
  }, { write: true, limit: 10 });
}
