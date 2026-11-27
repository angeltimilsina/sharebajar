import { listPools } from "@/lib/creator/pools";
import { handle } from "@/lib/creator/http";

/** Public explorer of deployed community pools (?kind=&network=). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  return handle(req, async () => ({ pools: await listPools({ kind: u.searchParams.get("kind") ?? undefined, network: u.searchParams.get("network") ?? undefined }) }));
}
