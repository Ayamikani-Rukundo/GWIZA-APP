import { authenticateUser, sendJson } from "../../server/supabase.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to review a school registration." });
  }
  const schoolId = typeof request.body?.schoolId === "string" ? request.body.schoolId : "";
  const action = request.body?.action;
  if (!uuidPattern.test(schoolId)) return sendJson(response, 400, { error: "Choose a valid school." });
  if (action !== "approve" && action !== "reject") return sendJson(response, 400, { error: "Choose approve or reject." });

  try {
    const auth = await authenticateUser(request);
    if (auth.error) return sendJson(response, auth.error.status, { error: auth.error.message });
    if (auth.profile.role !== "admin") return sendJson(response, 403, { error: "Only the GWIZA administrator can review school registrations." });

    if (action === "approve") {
      const { error } = await auth.userClient.rpc("approve_school_registration", { target_school_id: schoolId });
      if (error) {
        console.error("School registration approval failed.", { code: error.code, message: error.message });
        if (/School access is created during registration/i.test(error.message)) {
          return sendJson(response, 409, { error: "School approval is blocked by the database role guard. Apply migration 202612030005_school_approval_role_guard.sql, then retry." });
        }
        return sendJson(response, 409, { error: "The school request could not be approved. Refresh the school list and try again." });
      }
      return sendJson(response, 200, { ok: true });
    }

    const { data: school, error: schoolError } = await auth.serviceClient
      .from("schools")
      .select("id,pending_user_id")
      .eq("id", schoolId)
      .maybeSingle();
    if (schoolError) throw schoolError;
    if (!school?.pending_user_id) return sendJson(response, 409, { error: "There is no pending request for this school." });

    const { error: deleteError } = await auth.serviceClient.auth.admin.deleteUser(school.pending_user_id);
    if (deleteError) {
      console.error("School registration rejection could not remove the pending account.", deleteError.message);
      return sendJson(response, 500, { error: "The pending account could not be removed. Refresh and retry." });
    }
    return sendJson(response, 200, { ok: true });
  } catch (error) {
    console.error("School registration review endpoint failed.", error instanceof Error ? error.message : error);
    return sendJson(response, 500, { error: "School registration review is temporarily unavailable." });
  }
}
