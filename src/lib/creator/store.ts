import "server-only";
import { q, newId } from "@/lib/treasury/db";
import type { Session } from "@/lib/server/auth";
import { profileForSession } from "@/lib/pro/profile";
import { audit } from "./audit";
import {
  slugify, validateProject, ValidationError, type ComplianceStatus, type Links, type ProjectInput, type ProjectRole, type ProjectStatus, type RoadmapItem, type Tokenomics,
} from "./model";

/** Access errors carry an HTTP status for the API layer. */
export class CreatorError extends Error { constructor(public status: number, message: string) { super(message); } }

export const norm = (s: Pick<Session, "address" | "chainType">) => (s.chainType === "evm" ? s.address.toLowerCase() : s.address);

export interface Project {
  id: string; slug: string; ownerAddress: string; name: string; tagline: string; description: string; category: string;
  links: Links; roadmap: RoadmapItem[]; tokenomics: Tokenomics; status: ProjectStatus;
  verification: { level: "none" | "basic" | "verified"; checks?: string[]; note?: string; reviewedBy?: string; reviewedAt?: string };
  compliance: { status: ComplianceStatus; jurisdictions?: string[]; note?: string; reviewedBy?: string; reviewedAt?: string };
  launch: { chain: string; token: string; tx: string; at: string } | null;
  sponsored: boolean; createdAt: string; updatedAt: string; members?: number;
}

interface Row {
  id: string; slug: string; owner_profile_id: string; owner_address: string; name: string; tagline: string; description: string; category: string;
  links: string; roadmap: string; tokenomics: string; status: ProjectStatus; verification: string; compliance: string; launch: string | null;
  sponsored: boolean; created_at: string | Date; updated_at: string | Date; members?: string | number;
}

const toProject = (r: Row): Project => ({
  id: r.id, slug: r.slug, ownerAddress: r.owner_address, name: r.name, tagline: r.tagline, description: r.description, category: r.category,
  links: JSON.parse(r.links), roadmap: JSON.parse(r.roadmap), tokenomics: JSON.parse(r.tokenomics), status: r.status,
  verification: JSON.parse(r.verification), compliance: JSON.parse(r.compliance), launch: r.launch ? JSON.parse(r.launch) : null,
  sponsored: r.sponsored, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
  ...(r.members !== undefined ? { members: Number(r.members) } : {}),
});

const RANK: Record<ProjectRole, number> = { member: 1, moderator: 2, admin: 3, owner: 4 };

export async function roleOf(projectId: string, address: string | null): Promise<ProjectRole | null> {
  if (!address) return null;
  const r = (await q<{ role: ProjectRole }>("select role from creator_members where project_id=$1 and address=$2", [projectId, address]))[0];
  return r?.role ?? null;
}

/** Throws unless the signed-in wallet holds at least `min` in the project. */
export async function requireProjectRole(project: Project, session: Session | null, min: ProjectRole): Promise<{ address: string; role: ProjectRole }> {
  if (!session) throw new CreatorError(401, "Sign in with your wallet first.");
  const address = norm(session);
  const role = await roleOf(project.id, address);
  if (!role || RANK[role] < RANK[min]) throw new CreatorError(403, `This needs the ${min} role in ${project.name}.`);
  return { address, role };
}

export async function createProject(session: Session, input: unknown): Promise<Project> {
  const v = validateProject(input);
  const owner = norm(session);
  const profileId = await profileForSession(session);
  const mine = await q<{ n: string | number }>("select count(*) as n from creator_projects where owner_profile_id=$1", [profileId]);
  if (Number(mine[0]?.n ?? 0) >= 20) throw new CreatorError(429, "A creator can have up to 20 projects.");
  let slug = slugify(v.name);
  for (let i = 2; (await q("select 1 from creator_projects where slug=$1", [slug])).length; i++) slug = `${slugify(v.name).slice(0, 44)}-${i}`;
  const id = newId("prj");
  await q(`insert into creator_projects (id, slug, owner_profile_id, owner_address, name, tagline, description, category, links, roadmap, tokenomics) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, slug, profileId, owner, v.name, v.tagline, v.description, v.category, JSON.stringify(v.links), JSON.stringify(v.roadmap), JSON.stringify(v.tokenomics)]);
  await q("insert into creator_members (project_id, address, role) values ($1,$2,'owner')", [id, owner]);
  await audit(owner, "project.create", "project", id, { slug, name: v.name });
  return (await getProject(slug))!;
}

export async function getProject(slugOrId: string): Promise<Project | null> {
  const r = (await q<Row>("select p.*, (select count(*) from creator_members m where m.project_id=p.id) as members from creator_projects p where p.slug=$1 or p.id=$1", [slugOrId]))[0];
  return r ? toProject(r) : null;
}

export async function listProjects(opts: { owner?: string; status?: string; q?: string; limit?: number } = {}): Promise<Project[]> {
  const where: string[] = [], args: unknown[] = [];
  if (opts.owner) { args.push(opts.owner); where.push(`p.id in (select project_id from creator_members where address=$${args.length} and role in ('owner','admin'))`); }
  if (opts.status) { args.push(opts.status); where.push(`p.status=$${args.length}`); }
  else if (!opts.owner) where.push(`p.status <> 'draft' and p.status <> 'rejected'`); // the public directory shows submitted projects
  if (opts.q) { args.push(`%${opts.q.toLowerCase().slice(0, 60)}%`); where.push(`(lower(p.name) like $${args.length} or lower(p.tagline) like $${args.length})`); }
  args.push(Math.min(100, opts.limit ?? 50));
  const rows = await q<Row>(`select p.*, (select count(*) from creator_members m where m.project_id=p.id) as members from creator_projects p ${where.length ? "where " + where.join(" and ") : ""}
    order by p.sponsored desc, (p.status='verified' or p.status='launched') desc, p.updated_at desc limit $${args.length}`, args);
  return rows.map(toProject);
}

export async function updateProject(project: Project, session: Session, patch: Partial<ProjectInput>): Promise<Project> {
  const { address } = await requireProjectRole(project, session, "admin");
  if (project.status === "in_review") throw new CreatorError(409, "This project is under review. Withdraw it from review to make changes.");
  const merged = validateProject({ ...project, ...patch, links: { ...project.links, ...(patch.links ?? {}) } });
  // Material changes after verification send the project back for review.
  const material = merged.name !== project.name || JSON.stringify(merged.tokenomics) !== JSON.stringify(project.tokenomics);
  const status: ProjectStatus = (project.status === "verified" && material) ? "draft" : project.status;
  await q(`update creator_projects set name=$2, tagline=$3, description=$4, category=$5, links=$6, roadmap=$7, tokenomics=$8, status=$9, updated_at=now() where id=$1`,
    [project.id, merged.name, merged.tagline, merged.description, merged.category, JSON.stringify(merged.links), JSON.stringify(merged.roadmap), JSON.stringify(merged.tokenomics), status]);
  await audit(address, "project.update", "project", project.id, { fields: Object.keys(patch), reverify: status !== project.status });
  return (await getProject(project.id))!;
}

/** Owner submits for verification (and, where requested, compliance review). */
export async function submitForReview(project: Project, session: Session, opts: { compliance: boolean }) {
  const { address } = await requireProjectRole(project, session, "owner");
  if (project.status !== "draft" && project.status !== "rejected") throw new CreatorError(409, `Project is ${project.status.replace("_", " ")}.`);
  if (project.description.length < 100) throw new ValidationError("Add a description of at least 100 characters before submitting.");
  if (!project.links.website && !project.links.github && !project.links.docs) throw new ValidationError("Add a website, GitHub or documentation link before submitting.");
  const compliance = opts.compliance ? { ...project.compliance, status: "pending" as const } : project.compliance;
  await q("update creator_projects set status='in_review', compliance=$2, updated_at=now() where id=$1", [project.id, JSON.stringify(compliance)]);
  await audit(address, "project.submit", "project", project.id, { compliance: opts.compliance });
}

export async function withdrawFromReview(project: Project, session: Session) {
  const { address } = await requireProjectRole(project, session, "owner");
  if (project.status !== "in_review") throw new CreatorError(409, "Project isn't under review.");
  await q("update creator_projects set status='draft', updated_at=now() where id=$1", [project.id]);
  await audit(address, "project.withdraw_review", "project", project.id, {});
}

/** Platform reviewer decision (treasury admins, operator role or higher). */
export async function reviewProject(project: Project, reviewer: string, d: { verify?: "approve" | "reject"; level?: "basic" | "verified"; checks?: string[]; compliance?: "approve" | "reject"; jurisdictions?: string[]; note?: string }) {
  const at = new Date().toISOString();
  let status = project.status;
  let verification = project.verification, compliance = project.compliance;
  if (d.verify === "approve") { verification = { level: d.level ?? "basic", checks: (d.checks ?? []).slice(0, 12), note: d.note?.slice(0, 500), reviewedBy: reviewer, reviewedAt: at }; status = "verified"; }
  if (d.verify === "reject") { verification = { level: "none", note: d.note?.slice(0, 500), reviewedBy: reviewer, reviewedAt: at }; status = "rejected"; }
  if (d.compliance === "approve") compliance = { status: "approved", jurisdictions: (d.jurisdictions ?? []).map((j) => j.toUpperCase().slice(0, 2)).filter((j) => /^[A-Z]{2}$/.test(j)), note: d.note?.slice(0, 500), reviewedBy: reviewer, reviewedAt: at };
  if (d.compliance === "reject") compliance = { status: "rejected", note: d.note?.slice(0, 500), reviewedBy: reviewer, reviewedAt: at };
  if (project.status === "launched") status = "launched";
  await q("update creator_projects set status=$2, verification=$3, compliance=$4, updated_at=now() where id=$1", [project.id, status, JSON.stringify(verification), JSON.stringify(compliance)]);
  await audit(reviewer, "project.review", "project", project.id, d);
}

// ── Community ──────────────────────────────────────────────────────────────

export async function join(project: Project, session: Session | null) {
  if (!session) throw new CreatorError(401, "Sign in with your wallet to join.");
  const address = norm(session);
  await q("insert into creator_members (project_id, address, role) values ($1,$2,'member') on conflict do nothing", [project.id, address]);
  await audit(address, "member.join", "project", project.id, {});
}

export async function leave(project: Project, session: Session | null) {
  if (!session) throw new CreatorError(401, "Sign in first.");
  const address = norm(session);
  if ((await roleOf(project.id, address)) === "owner") throw new CreatorError(409, "The owner can't leave their own project.");
  await q("delete from creator_members where project_id=$1 and address=$2", [project.id, address]);
  await audit(address, "member.leave", "project", project.id, {});
}

export async function setRole(project: Project, session: Session, target: string, role: Exclude<ProjectRole, "owner">) {
  const { address } = await requireProjectRole(project, session, "owner");
  const cur = await roleOf(project.id, target);
  if (!cur) throw new CreatorError(404, "That wallet isn't a member.");
  if (cur === "owner") throw new CreatorError(409, "The owner's role can't be changed.");
  await q("update creator_members set role=$3 where project_id=$1 and address=$2", [project.id, target, role]);
  await audit(address, "member.role", "project", project.id, { target, role });
}

export async function members(projectId: string) {
  const rows = await q<{ address: string; role: ProjectRole; joined_at: string | Date }>("select address, role, joined_at from creator_members where project_id=$1 order by case role when 'owner' then 0 when 'admin' then 1 when 'moderator' then 2 else 3 end, joined_at limit 500", [projectId]);
  return rows.map((r) => ({ address: r.address, role: r.role, joinedAt: new Date(r.joined_at).toISOString() }));
}

export async function announce(project: Project, session: Session, input: { title?: unknown; body?: unknown }) {
  const { address } = await requireProjectRole(project, session, "moderator");
  const title = String(input.title ?? "").trim().slice(0, 120), body = String(input.body ?? "").trim().slice(0, 4000);
  if (title.length < 3 || body.length < 3) throw new ValidationError("Add a title and a message.");
  const id = newId("ann");
  await q("insert into creator_announcements (id, project_id, author, title, body) values ($1,$2,$3,$4,$5)", [id, project.id, address, title, body]);
  await audit(address, "announcement.create", "project", project.id, { id, title });
  return id;
}

export async function announcements(projectId: string, limit = 30) {
  const rows = await q<{ id: string; author: string; title: string; body: string; created_at: string | Date }>("select * from creator_announcements where project_id=$1 order by created_at desc limit $2", [projectId, limit]);
  return rows.map((r) => ({ id: r.id, author: r.author, title: r.title, body: r.body, createdAt: new Date(r.created_at).toISOString() }));
}

export async function recordLaunch(project: Project, session: Session, launch: { chain: string; token: string; tx: string }) {
  const { address } = await requireProjectRole(project, session, "owner");
  // The token must be a launch recorded (and verified on-chain) by the existing launchpad, from this owner's wallet.
  const rec = (await q<{ creator: string; chain: string }>("select creator, chain from token_launches where mint=$1", [launch.token]))[0];
  if (!rec) throw new CreatorError(404, "Launch the token with the BAJAR Launchpad first; its on-chain record wasn't found.");
  const same = (a: string, b: string) => (a.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b); // Solana addresses are case-sensitive
  if (!same(rec.creator, project.ownerAddress)) throw new CreatorError(403, "That token wasn't launched by this project's owner wallet.");
  const value = { chain: rec.chain, token: launch.token, tx: launch.tx.slice(0, 120), at: new Date().toISOString() };
  await q("update creator_projects set launch=$2, status=case when status='verified' then 'launched' else status end, updated_at=now() where id=$1", [project.id, JSON.stringify(value)]);
  await audit(address, "project.launch", "project", project.id, value);
}
