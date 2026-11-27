import { currentSession } from "@/lib/pro/profile";
import { announcements, CreatorError, getProject, members, norm, roleOf, updateProject } from "@/lib/creator/store";
import { listPools, mainnetAllowed } from "@/lib/creator/pools";
import { listProposals } from "@/lib/creator/governance";
import { auditFor } from "@/lib/creator/audit";
import { body, handle } from "@/lib/creator/http";

async function load(slug: string) {
  const p = await getProject(slug);
  if (!p) throw new CreatorError(404, "Project not found.");
  return p;
}

/** Everything a project page shows: project, viewer role, members, pools, announcements, proposals, public audit trail. */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const project = await load(slug);
    const s = await currentSession().catch(() => null);
    const role = s ? await roleOf(project.id, norm(s)) : null;
    if (project.status === "draft" && !role) throw new CreatorError(404, "Project not found.");
    const [m, pools, ann, props, trail] = await Promise.all([members(project.id), listPools({ projectId: project.id }), announcements(project.id), listProposals(project.id), auditFor("project", project.id, 30)]);
    return { project, role, members: m, pools, announcements: ann, proposals: props, audit: trail, mainnet: mainnetAllowed(project) };
  });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    return { project: await updateProject(await load(slug), s, await body(req)) };
  }, { write: true });
}
