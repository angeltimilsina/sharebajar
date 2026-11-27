import { currentSession } from "@/lib/pro/profile";
import { q } from "@/lib/treasury/db";
import { CreatorError, getProject, requireProjectRole } from "@/lib/creator/store";
import { handle } from "@/lib/creator/http";

/** Admins+: community growth, pool funding (from indexed on-chain events) and governance participation. */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const p = await getProject(slug);
    if (!p) throw new CreatorError(404, "Project not found.");
    await requireProjectRole(p, await currentSession(), "admin");
    const [growth, funding, gov] = await Promise.all([
      q<{ day: string; n: string | number }>("select to_char(date_trunc('day', joined_at), 'YYYY-MM-DD') as day, count(*) as n from creator_members where project_id=$1 group by 1 order by 1", [p.id]),
      q<{ pool_id: string; name: string; raised: string | null; participants: string | number; released: string | null }>(`select c.id as pool_id, c.name,
          (select coalesce(sum(amount_units::numeric),0)::text from pool_events e where e.pool_id=c.id and e.kind='Contributed') as raised,
          (select count(distinct address) from pool_events e where e.pool_id=c.id and e.kind='Contributed') as participants,
          (select coalesce(sum(amount_units::numeric),0)::text from pool_events e where e.pool_id=c.id and e.kind='MilestoneReleased') as released
        from community_pools c where c.project_id=$1`, [p.id]),
      q<{ proposals: string | number; votes: string | number; voters: string | number }>(`select (select count(*) from governance_proposals where project_id=$1) as proposals,
          (select count(*) from governance_votes v join governance_proposals g on g.id=v.proposal_id where g.project_id=$1) as votes,
          (select count(distinct voter) from governance_votes v join governance_proposals g on g.id=v.proposal_id where g.project_id=$1) as voters`, [p.id]),
    ]);
    return {
      members: { total: p.members ?? 0, byDay: growth.map((g) => ({ day: g.day, joined: Number(g.n) })) },
      pools: funding.map((f) => ({ id: f.pool_id, name: f.name, raisedUnits: (f.raised ?? "0").split(".")[0], releasedUnits: (f.released ?? "0").split(".")[0], participants: Number(f.participants) })),
      governance: { proposals: Number(gov[0]?.proposals ?? 0), votes: Number(gov[0]?.votes ?? 0), voters: Number(gov[0]?.voters ?? 0) },
      note: "Funding figures come from indexed on-chain events; open a pool to sync its latest events.",
    };
  });
}
