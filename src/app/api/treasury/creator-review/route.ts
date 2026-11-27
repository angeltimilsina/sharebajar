import { requireRole } from "@/lib/treasury/access";
import { handle as treasuryHandle, TreasuryError } from "@/lib/treasury/http";
import { listProjects, getProject, reviewProject } from "@/lib/creator/store";
import { verifyAudit } from "@/lib/creator/audit";

/** Platform reviewers (treasury admins): the verification and compliance queue, plus audit-chain status. */
export async function GET(req: Request) {
  return treasuryHandle(async () => {
    await requireRole(req, "viewer", "creator-review.read");
    const [queue, recent, chain] = await Promise.all([listProjects({ status: "in_review", limit: 100 }), listProjects({ limit: 30 }), verifyAudit()]);
    return { queue, recent, audit: chain };
  });
}

/** Operators+: approve or reject verification and/or compliance for a project. */
export async function POST(req: Request) {
  return treasuryHandle(async () => {
    const actor = await requireRole(req, "operator", "creator-review.decide", { fresh: true });
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const p = b?.project ? await getProject(String(b.project)) : null;
    if (!p) throw new TreasuryError(404, "Project not found");
    const verify = b?.verify === "approve" || b?.verify === "reject" ? b.verify : undefined;
    const compliance = b?.compliance === "approve" || b?.compliance === "reject" ? b.compliance : undefined;
    if (!verify && !compliance) throw new TreasuryError(400, "Nothing to decide");
    await reviewProject(p, actor.address, {
      verify, compliance, level: b?.level === "verified" ? "verified" : "basic",
      checks: Array.isArray(b?.checks) ? (b!.checks as unknown[]).map(String) : [], jurisdictions: Array.isArray(b?.jurisdictions) ? (b!.jurisdictions as unknown[]).map(String) : [],
      note: typeof b?.note === "string" ? b.note : undefined,
    });
    return { project: await getProject(p.id) };
  });
}
