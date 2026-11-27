import { currentSession } from "@/lib/pro/profile";
import { announce, CreatorError, getProject } from "@/lib/creator/store";
import { body, handle } from "@/lib/creator/http";

/** Moderators+: post an announcement to the project's community. */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    return { id: await announce(p, s, await body(req)) };
  }, { write: true, limit: 10 });
}
