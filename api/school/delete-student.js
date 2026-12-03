import { authenticateUser, removeUserAvatarFiles, sendJson } from "../../server/supabase.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to remove a student account." });
  }

  const studentId = typeof request.body?.userId === "string" ? request.body.userId : "";
  if (!uuidPattern.test(studentId)) return sendJson(response, 400, { error: "Choose a valid student account." });
  try {
    const auth = await authenticateUser(request);
    if (auth.error) return sendJson(response, auth.error.status, { error: auth.error.message });
    if (auth.profile.role !== "school" || !auth.profile.school_id) {
      return sendJson(response, 403, { error: "Only a registered school can manage its student accounts." });
    }

    const { data: student, error: studentError } = await auth.serviceClient
      .from("profiles")
      .select("id,role,school_id")
      .eq("id", studentId)
      .maybeSingle();
    if (studentError) throw studentError;
    if (!student || student.role !== "student" || student.school_id !== auth.profile.school_id) {
      return sendJson(response, 404, { error: "That student account is not in your school." });
    }

    await removeUserAvatarFiles(auth.serviceClient, studentId);
    const { error: deleteError } = await auth.serviceClient.auth.admin.deleteUser(studentId);
    if (deleteError) {
      console.error("School student deletion failed.", deleteError.message);
      return sendJson(response, 500, { error: "The student account could not be permanently deleted." });
    }
    return sendJson(response, 200, { ok: true });
  } catch (error) {
    console.error("School student deletion endpoint failed.", error instanceof Error ? error.message : error);
    return sendJson(response, 500, { error: "The student account could not be deleted." });
  }
}
