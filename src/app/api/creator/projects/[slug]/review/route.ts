import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject, submitForReview, withdrawFromReview } from "@/lib/creator/store";
import { body, handle } from "@/lib/creator/http";

/** Owner: submit for verification (optionally compliance review), or withdraw. */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    const b = await body(req);
    if (b.action === "withdraw") await withdrawFromReview(p, s);
    else await submitForReview(p, s, { compliance: b.compliance === true });
    return { project: await getProject(slug) };
  }, { write: true, limit: 10 });
}
