import { authenticateUser, removeUserAvatarFiles, sendJson } from "../../server/supabase.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to permanently delete a school." });
  }
  const schoolId = typeof request.body?.schoolId === "string" ? request.body.schoolId : "";
  const confirmationName = typeof request.body?.confirmationName === "string" ? request.body.confirmationName.trim() : "";
  if (!uuidPattern.test(schoolId)) return sendJson(response, 400, { error: "Choose a valid school." });

  try {
    const auth = await authenticateUser(request);
    if (auth.error) return sendJson(response, auth.error.status, { error: auth.error.message });
    if (auth.profile.role !== "admin") return sendJson(response, 403, { error: "Only the GWIZA administrator can delete a school." });

    const { data: school, error: schoolError } = await auth.serviceClient
      .from("schools")
      .select("id,name,pending_user_id")
      .eq("id", schoolId)
      .maybeSingle();
    if (schoolError) throw schoolError;
    if (!school) return sendJson(response, 404, { error: "This school no longer exists." });
    if (confirmationName !== school.name) return sendJson(response, 400, { error: "Type the exact school name to confirm deletion." });

    const { data: profiles, error: profilesError } = await auth.serviceClient
      .from("profiles")
      .select("id")
      .eq("school_id", schoolId);
    if (profilesError) throw profilesError;
    const userIds = [...new Set([...(profiles ?? []).map((profile) => profile.id), ...(school.pending_user_id ? [school.pending_user_id] : [])])];
    const deletedIds = [];
    for (const userId of userIds) {
      await removeUserAvatarFiles(auth.serviceClient, userId);
      const { error } = await auth.serviceClient.auth.admin.deleteUser(userId);
      if (error) {
        console.error("School account deletion stopped after partial progress.", { schoolId, userId, message: error.message, deletedIds });
        return sendJson(response, 500, {
          error: `Deletion stopped after ${deletedIds.length} account(s). Retry after checking the school roster.`,
        });
      }
      deletedIds.push(userId);
    }

    const { error: removeSchoolError } = await auth.serviceClient.from("schools").delete().eq("id", schoolId);
    if (removeSchoolError) {
      console.error("School roster deletion failed after account cleanup.", { schoolId, message: removeSchoolError.message });
      return sendJson(response, 500, { error: "Accounts were removed, but the school record could not be deleted. Contact support." });
    }
    return sendJson(response, 200, { ok: true, deletedAccounts: deletedIds.length, schoolName: school.name });
  } catch (error) {
    console.error("School deletion endpoint failed.", error instanceof Error ? error.message : error);
    return sendJson(response, 500, { error: "The school could not be permanently deleted." });
  }
}
