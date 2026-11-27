import { currentSession } from "@/lib/pro/profile";
import { createProject, listProjects, norm } from "@/lib/creator/store";
import { body, handle } from "@/lib/creator/http";

/** Public project directory (submitted projects), or ?mine=1 for the signed-in creator's projects. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  return handle(req, async () => {
    if (u.searchParams.get("mine") === "1") {
      const s = await currentSession();
      return { projects: s ? await listProjects({ owner: norm(s) }) : [], signedIn: !!s };
    }
    return { projects: await listProjects({ q: u.searchParams.get("q") ?? undefined }) };
  });
}

export async function POST(req: Request) {
  return handle(req, async () => {
    const s = await currentSession();
    if (!s) throw new (await import("@/lib/creator/store")).CreatorError(401, "Sign in with your wallet to create a project.");
    return { project: await createProject(s, await body(req)) };
  }, { write: true, limit: 10 });
}
