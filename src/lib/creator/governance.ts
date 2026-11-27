import "server-only";
import { q, newId } from "@/lib/treasury/db";
import type { Session } from "@/lib/server/auth";
import { verifyEvm, verifySolana } from "@/lib/server/auth";
import { audit } from "./audit";
import { ValidationError, type ProposalKind, type VotingMode } from "./model";
import { contributionOf, getPool } from "./pools";
import { CreatorError, norm, requireProjectRole, roleOf, type Project } from "./store";

/**
 * Project governance. Proposals are off-chain; every vote is a wallet
 * signature over the exact proposal and choice, verified by the server and
 * published with the signature so anyone can re-check the tally.
 * Milestone-approval and treasury proposals are binding only socially: the
 * pool contract releases funds when its signers approve on-chain.
 */
export interface Proposal {
  id: string; projectId: string; poolId: string | null; kind: ProposalKind; title: string; body: string; options: string[]; voting: VotingMode;
  milestone: number | null; startsAt: string; endsAt: string; createdBy: string; createdAt: string;
  tally?: { choice: string; weight: string; votes: number }[]; open?: boolean;
}

export async function createProposal(project: Project, session: Session, input: Record<string, unknown>): Promise<Proposal> {
  const kind = (["general", "treasury_expenditure", "milestone_approval", "parameter"] as const).find((k) => k === input.kind) ?? "general";
  // General proposals: moderators+; anything about money or parameters: admins+.
  const { address } = await requireProjectRole(project, session, kind === "general" ? "moderator" : "admin");
  const title = String(input.title ?? "").trim().slice(0, 140), body = String(input.body ?? "").trim().slice(0, 8000);
  if (title.length < 5 || body.length < 20) throw new ValidationError("Add a title (5+ characters) and a description (20+ characters).");
  const options = [...new Set((Array.isArray(input.options) && input.options.length ? input.options : ["For", "Against", "Abstain"]).map((o) => String(o).trim().slice(0, 40)).filter(Boolean))].slice(0, 8);
  if (options.length < 2) throw new ValidationError("A proposal needs at least two options.");
  const voting: VotingMode = input.voting === "contribution_weighted" ? "contribution_weighted" : "one_member_one_vote";
  let poolId: string | null = null, milestone: number | null = null;
  if (voting === "contribution_weighted" || kind === "milestone_approval" || kind === "treasury_expenditure") {
    const pool = input.poolId ? await getPool(String(input.poolId)) : null;
    if (!pool || pool.projectId !== project.id) throw new ValidationError("Choose one of this project's pools.");
    if (voting === "contribution_weighted" && !pool.contract) throw new ValidationError("Contribution-weighted votes need a deployed pool.");
    poolId = pool.id;
    if (kind === "milestone_approval") {
      milestone = Math.trunc(Number(input.milestone));
      if (!(milestone >= 0 && milestone < pool.milestones.length)) throw new ValidationError("Choose a milestone of that pool.");
    }
  }
  const days = Math.min(30, Math.max(1, Math.trunc(Number(input.days ?? 7))));
  const id = newId("prop");
  await q(`insert into governance_proposals (id, project_id, pool_id, kind, title, body, options, voting, milestone, ends_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(days => $10), $11)`,
    [id, project.id, poolId, kind, title, body, JSON.stringify(options), voting, milestone, days, address]);
  await audit(address, "proposal.create", "project", project.id, { id, kind, title, voting });
  return (await getProposal(id))!;
}

interface Row { id: string; project_id: string; pool_id: string | null; kind: ProposalKind; title: string; body: string; options: string; voting: VotingMode; milestone: number | null; starts_at: string | Date; ends_at: string | Date; created_by: string; created_at: string | Date }
const toProposal = (r: Row): Proposal => ({
  id: r.id, projectId: r.project_id, poolId: r.pool_id, kind: r.kind, title: r.title, body: r.body, options: JSON.parse(r.options), voting: r.voting, milestone: r.milestone,
  startsAt: new Date(r.starts_at).toISOString(), endsAt: new Date(r.ends_at).toISOString(), createdBy: r.created_by, createdAt: new Date(r.created_at).toISOString(),
  open: Date.now() < new Date(r.ends_at).getTime(),
});

export async function tally(proposalId: string) {
  const rows = await q<{ choice: string; weight: string }>("select choice, weight from governance_votes where proposal_id=$1", [proposalId]);
  const m = new Map<string, { weight: bigint; votes: number }>();
  for (const r of rows) { const e = m.get(r.choice) ?? { weight: 0n, votes: 0 }; e.weight += BigInt(r.weight); e.votes++; m.set(r.choice, e); }
  return [...m.entries()].map(([choice, e]) => ({ choice, weight: e.weight.toString(), votes: e.votes }));
}

export async function getProposal(id: string): Promise<Proposal | null> {
  const r = (await q<Row>("select * from governance_proposals where id=$1", [id]))[0];
  return r ? { ...toProposal(r), tally: await tally(id) } : null;
}

export async function listProposals(projectId: string): Promise<Proposal[]> {
  const rows = await q<Row>("select * from governance_proposals where project_id=$1 order by created_at desc limit 100", [projectId]);
  return Promise.all(rows.map(async (r) => ({ ...toProposal(r), tally: await tally(r.id) })));
}

/** The exact text a voter signs. */
export function voteMessage(p: { slug: string; proposalId: string; title: string; choice: string; voter: string; issuedAt: string; host: string }) {
  return [`BAJAR governance vote`, `Project: ${p.slug}`, `Proposal: ${p.proposalId}`, `Title: ${p.title}`, `Choice: ${p.choice}`, `Voter: ${p.voter}`, `Issued: ${p.issuedAt}`, `Domain: ${p.host}`].join("\n");
}

/** Voting power: one member one vote, or the voter's net contribution to the proposal's pool (indexed on-chain events). */
export async function votingPower(project: Project, proposal: Proposal, voter: string): Promise<bigint> {
  if (proposal.voting === "one_member_one_vote") return (await roleOf(project.id, voter)) ? 1n : 0n;
  return proposal.poolId ? await contributionOf(proposal.poolId, voter) : 0n;
}

export async function castVote(project: Project, proposal: Proposal, session: Session | null, input: { choice?: unknown; issuedAt?: unknown; signature?: unknown }, host: string) {
  if (!session) throw new CreatorError(401, "Sign in with your wallet to vote.");
  if (!proposal.open) throw new CreatorError(409, "Voting has closed.");
  const voter = norm(session);
  const choice = String(input.choice ?? "");
  if (!proposal.options.includes(choice)) throw new ValidationError("Not an option of this proposal.");
  const issuedAt = String(input.issuedAt ?? "");
  const age = Date.now() - Date.parse(issuedAt);
  if (!(age >= -60_000 && age <= 10 * 60_000)) throw new ValidationError("This vote signature expired. Sign again.");
  const signature = String(input.signature ?? "").slice(0, 200);
  const message = voteMessage({ slug: project.slug, proposalId: proposal.id, title: proposal.title, choice, voter, issuedAt, host });
  const ok = session.chainType === "solana" ? verifySolana(message, signature, session.address) : verifyEvm(message, signature, session.address);
  if (!ok) throw new CreatorError(401, "The signature doesn't match this vote.");
  const weight = await votingPower(project, proposal, voter);
  if (weight <= 0n) throw new CreatorError(403, proposal.voting === "one_member_one_vote" ? "Join the project's community to vote." : "Only contributors to this pool can vote on it.");
  const ins = await q("insert into governance_votes (proposal_id, voter, choice, weight, message, signature) values ($1,$2,$3,$4,$5,$6) on conflict (proposal_id, voter) do nothing returning 1", [proposal.id, voter, choice, weight.toString(), message, signature]);
  if (!ins.length) throw new CreatorError(409, "You already voted on this proposal.");
  await audit(voter, "proposal.vote", "project", project.id, { proposal: proposal.id, choice, weight: weight.toString() });
}

export async function votes(proposalId: string) {
  const rows = await q<{ voter: string; choice: string; weight: string; message: string; signature: string; created_at: string | Date }>("select * from governance_votes where proposal_id=$1 order by created_at", [proposalId]);
  return rows.map((r) => ({ voter: r.voter, choice: r.choice, weight: r.weight, message: r.message, signature: r.signature, at: new Date(r.created_at).toISOString() }));
}

export async function comment(project: Project, proposal: Proposal, session: Session | null, body: unknown) {
  if (!session) throw new CreatorError(401, "Sign in to comment.");
  const author = norm(session);
  if (!(await roleOf(project.id, author))) throw new CreatorError(403, "Join the project's community to comment.");
  const text = String(body ?? "").trim().slice(0, 2000);
  if (text.length < 2) throw new ValidationError("Write a comment.");
  const id = newId("cmt");
  await q("insert into governance_comments (id, proposal_id, author, body) values ($1,$2,$3,$4)", [id, proposal.id, author, text]);
  return id;
}

export async function comments(proposalId: string) {
  const rows = await q<{ id: string; author: string; body: string; created_at: string | Date }>("select * from governance_comments where proposal_id=$1 order by created_at limit 300", [proposalId]);
  return rows.map((r) => ({ id: r.id, author: r.author, body: r.body, at: new Date(r.created_at).toISOString() }));
}
