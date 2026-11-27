import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject } from "@/lib/creator/store";
import { createProposal } from "@/lib/creator/governance";
import { body, handle } from "@/lib/creator/http";

/** Moderators+ (general) or admins+ (treasury, milestone, parameter): open a governance proposal. */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    return { proposal: await createProposal(p, s, await body(req)) };
  }, { write: true, limit: 10 });
}
