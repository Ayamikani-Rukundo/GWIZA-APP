import { createServiceClient, createUserClient, getBearerToken, sendJson } from "../../server/supabase.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to delete an account." });
  }

  const accessToken = getBearerToken(request);
  if (!accessToken) return sendJson(response, 401, { error: "Sign in as an administrator to continue." });

  const userId = typeof request.body?.userId === "string" ? request.body.userId : "";
  if (!uuidPattern.test(userId)) return sendJson(response, 400, { error: "Choose a valid account to delete." });

  try {
    const serviceClient = createServiceClient();
    const userClient = createUserClient(accessToken);
    const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
    if (authError || !authData.user) return sendJson(response, 401, { error: "Your session has expired. Sign in again." });
    if (authData.user.id === userId) return sendJson(response, 400, { error: "You cannot delete the active administrator account." });

    const { data: actor, error: actorError } = await serviceClient
      .from("profiles")
      .select("role")
      .eq("id", authData.user.id)
      .maybeSingle();
    if (actorError) {
      console.error("Could not verify the administrator role.", actorError.message);
      return sendJson(response, 500, { error: "Administrator access could not be verified." });
    }
    if (actor?.role !== "admin") return sendJson(response, 403, { error: "Only a GWIZA administrator can delete accounts." });

    const { data: target, error: targetError } = await serviceClient
      .from("profiles")
      .select("id,role")
      .eq("id", userId)
      .maybeSingle();
    if (targetError) {
      console.error("Could not load the account selected for deletion.", targetError.message);
      return sendJson(response, 500, { error: "The selected account could not be loaded." });
    }
    if (!target) return sendJson(response, 404, { error: "This account no longer exists." });
    if (target.role === "admin") return sendJson(response, 403, { error: "Administrator accounts cannot be deleted from this screen." });
    if (target.role === "school") return sendJson(response, 409, { error: "Use the school Danger Zone so its student accounts and records are removed together." });

    const { error: preflightError } = await userClient.rpc("admin_can_delete_gwiza_user", {
      target_user_id: userId,
    });
    if (preflightError) {
      console.error("Account deletion preflight failed.", preflightError.message);
      return sendJson(response, 409, { error: "Account deletion is not ready. Apply the latest Supabase migration, then try again." });
    }

    const filePaths = [];
    for (let offset = 0; ; offset += 1000) {
      const { data: storedFiles, error: listError } = await serviceClient.storage
        .from("avatars")
        .list(userId, { limit: 1000, offset });
      if (listError) {
        console.error("Could not list profile photos for deletion.", listError.message);
        return sendJson(response, 500, { error: "Profile photos could not be removed, so the account was not deleted." });
      }
      filePaths.push(...(storedFiles ?? []).filter((file) => file.id).map((file) => `${userId}/${file.name}`));
      if (!storedFiles || storedFiles.length < 1000) break;
    }

    for (let index = 0; index < filePaths.length; index += 100) {
      const { error: storageError } = await serviceClient.storage.from("avatars").remove(filePaths.slice(index, index + 100));
      if (storageError) {
        console.error("Could not remove profile photos for deletion.", storageError.message);
        return sendJson(response, 500, { error: "Profile photos could not be removed, so the account was not deleted." });
      }
    }

    const { error: deleteError } = await serviceClient.auth.admin.deleteUser(userId);
    if (deleteError) {
      console.error("Permanent account deletion failed.", deleteError.message);
      return sendJson(response, 500, { error: "The account could not be permanently deleted. Contact the administrator before retrying." });
    }

    return sendJson(response, 200, { ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown server error";
    console.error("Account deletion endpoint failed.", message);
    if (message.includes("not configured for server functions")) {
      return sendJson(response, 503, { error: "Set the Supabase URL, public anon key, and server-only SUPABASE_SERVICE_ROLE_KEY in Vercel." });
    }
    return sendJson(response, 500, { error: "The account could not be permanently deleted." });
  }
}
