import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject } from "@/lib/creator/store";
import { comment, getProposal } from "@/lib/creator/governance";
import { body, handle } from "@/lib/creator/http";

/** Members: join the discussion on a proposal. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const proposal = await getProposal(id);
    if (!proposal) throw new CreatorError(404, "Proposal not found.");
    return { id: await comment((await getProject(proposal.projectId))!, proposal, await currentSession(), (await body(req)).body) };
  }, { write: true, limit: 20 });
}
