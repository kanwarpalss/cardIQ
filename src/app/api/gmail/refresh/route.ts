import { createClient } from "@/lib/supabase/server";
import { requestRefresh } from "@/lib/gmail/refresh-jobs";

export async function POST() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });

  try {
    if (!await requestRefresh(db, user.id)) {
      return Response.json({ error: "The Mini worker has not been configured for this account." }, { status: 404 });
    }
  } catch {
    return Response.json({ error: "Could not queue Gmail refresh. Please retry." }, { status: 503 });
  }
  return Response.json({ status: "accepted" }, { status: 202 });
}
