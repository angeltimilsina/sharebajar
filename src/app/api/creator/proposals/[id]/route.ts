import { CreatorError } from "@/lib/creator/store";
import { comments, getProposal, votes } from "@/lib/creator/governance";
import { handle } from "@/lib/creator/http";

/** A proposal with its tally, every signed vote (verifiable) and the discussion. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const p = await getProposal(id);
    if (!p) throw new CreatorError(404, "Proposal not found.");
    return { proposal: p, votes: await votes(id), comments: await comments(id) };
  });
}
