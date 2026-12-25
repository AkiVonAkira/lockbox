import { NewShare } from "~/domain/share";
import { env } from "~/env";
import { admit } from "~/server/auth/hosts";
import { MAX_UPLOAD_BYTES, readJson } from "~/server/body";
import { sharesStore } from "~/server/db";
import { hasBearer, noStore as json } from "~/server/http";
import { shareUrl } from "~/server/links";

export const dynamic = "force-dynamic";

/**
 * Creates a share for an agent. Admin URL only, and only with LOCKBOX_SERVICE_TOKEN as a bearer token,
 * never a cookie. The middleware does not run here (see its matcher), so this checks the host itself.
 * Answers with the link and the PIN, once.
 */
export async function POST(request: Request) {
  const admitted = admit(request.headers, "/api/shares", process.env.NODE_ENV === "development");
  if ("refusal" in admitted) return admitted.refusal;
  if (!hasBearer(request, env.LOCKBOX_SERVICE_TOKEN)) return json({ error: "unauthorized" }, 401);
  const read = await readJson(request, MAX_UPLOAD_BYTES);
  if (!read) return json({ error: "too large", limit: MAX_UPLOAD_BYTES }, 413);
  const parsed = NewShare.safeParse(read.json);
  if (!parsed.success) return json({ error: "invalid", issues: parsed.error.issues.slice(0, 5) }, 400);
  const { id, pin, expiresAt } = sharesStore().create(parsed.data);
  return json({ id, url: shareUrl(id), pin, expiresAt: expiresAt.toISOString() }, 201);
}
