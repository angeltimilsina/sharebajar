import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject, norm } from "@/lib/creator/store";
import { castVote, getProposal, voteMessage } from "@/lib/creator/governance";
import { requestHost } from "@/lib/server/guard";
import { body, handle } from "@/lib/creator/http";

const load = async (id: string) => {
  const proposal = await getProposal(id);
  if (!proposal) throw new CreatorError(404, "Proposal not found.");
  return { proposal, project: (await getProject(proposal.projectId))! };
};

/** The exact message to sign for a choice (?choice=For). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in with your wallet to vote.");
    const { proposal, project } = await load(id);
    const choice = new URL(req.url).searchParams.get("choice") ?? "";
    if (!proposal.options.includes(choice)) throw new CreatorError(400, "Not an option of this proposal.");
    const issuedAt = new Date().toISOString();
    return { issuedAt, message: voteMessage({ slug: project.slug, proposalId: proposal.id, title: proposal.title, choice, voter: norm(s), issuedAt, host: requestHost(req) }) };
  });
}

/** Submit a signed vote. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(req, async () => {
    const { proposal, project } = await load(id);
    await castVote(project, proposal, await currentSession(), await body(req), requestHost(req));
    return { proposal: await getProposal(id) };
  }, { write: true, limit: 20 });
}
