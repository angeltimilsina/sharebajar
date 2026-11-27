import { currentSession } from "@/lib/pro/profile";
import { CreatorError, getProject, join, leave, members, setRole } from "@/lib/creator/store";
import { body, handle } from "@/lib/creator/http";

const load = async (slug: string) => { const p = await getProject(slug); if (!p) throw new CreatorError(404, "Project not found."); return p; };

export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => ({ members: await members((await load(slug)).id) }));
}
/** Join the community. */
export async function POST(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => { await join(await load(slug), await currentSession()); return { ok: true }; }, { write: true });
}
/** Leave the community. */
export async function DELETE(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => { await leave(await load(slug), await currentSession()); return { ok: true }; }, { write: true });
}
/** Owner: change a member's role. */
export async function PATCH(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new CreatorError(401, "Sign in first.");
    const b = await body(req);
    const role = (["admin", "moderator", "member"] as const).find((r) => r === b.role);
    if (!role || typeof b.address !== "string") throw new CreatorError(400, "Give a member address and a role (admin, moderator or member).");
    await setRole(await load(slug), s, b.address.startsWith("0x") ? b.address.toLowerCase() : b.address, role);
    return { ok: true };
  }, { write: true });
}
