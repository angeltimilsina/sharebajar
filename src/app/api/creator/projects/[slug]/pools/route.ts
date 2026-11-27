import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject } from "@/lib/creator/store";
import { createPool } from "@/lib/creator/pools";
import { body, handle } from "@/lib/creator/http";

/** Admins+: define a community pool (deployed afterwards from the creator's wallet). */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    return { pool: await createPool(p, s, await body(req)) };
  }, { write: true, limit: 10 });
}
