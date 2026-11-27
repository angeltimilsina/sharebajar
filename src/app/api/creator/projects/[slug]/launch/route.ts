import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject, recordLaunch } from "@/lib/creator/store";
import { body, handle } from "@/lib/creator/http";

/** Owner: link a token launched with the BAJAR Launchpad (verified on-chain there) to this project. */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    const b = await body(req);
    await recordLaunch(p, s, { chain: String(b.chain ?? ""), token: String(b.token ?? ""), tx: String(b.tx ?? "") });
    return { project: await getProject(slug) };
  }, { write: true, limit: 10 });
}
