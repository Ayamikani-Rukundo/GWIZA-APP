import { randomUUID } from "node:crypto";
import { createServiceClient, sendJson } from "../../server/supabase.js";
import { createProvisionedAuthUser } from "../../server/provisioning.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to request a school account." });
  }

  const body = request.body ?? {};
  const schoolId = typeof body.schoolId === "string" ? body.schoolId : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (!uuidPattern.test(schoolId)) return sendJson(response, 400, { error: "Choose a participating school." });
  if (!emailPattern.test(email)) return sendJson(response, 400, { error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 256) return sendJson(response, 400, { error: "Use a password between 8 and 256 characters." });
  if (!displayName || displayName.length > 70) return sendJson(response, 400, { error: "Enter a name between 1 and 70 characters." });

  try {
    const serviceClient = createServiceClient();
    const { data: school, error: schoolError } = await serviceClient
      .from("schools")
      .select("id,name,active,registered_user_id,pending_user_id")
      .eq("id", schoolId)
      .maybeSingle();
    if (schoolError) throw schoolError;
    if (!school?.active) return sendJson(response, 404, { error: "That participating school is unavailable." });
    if (school.registered_user_id) return sendJson(response, 409, { error: "This school already has a GWIZA account. Sign in with that account or contact the GWIZA administrator." });
    if (school.pending_user_id) return sendJson(response, 409, { error: "This school already has a request awaiting the GWIZA administrator's review." });

    const { data, error } = await createProvisionedAuthUser(serviceClient, {
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName, school_id: schoolId, role: "pending_school" },
    }, { role: "pending_school", schoolId });
    if (error) {
      if (/already|registered/i.test(error.message)) return sendJson(response, 409, { error: "An account with this email already exists." });
      if (/request awaiting review|already has an account/i.test(error.message)) return sendJson(response, 409, { error: "This school already has a request or account. Contact the GWIZA administrator if you need help." });
      if (/database error creating new user/i.test(error.message)) {
        const reference = randomUUID();
        console.error("Supabase rejected a pending school account in its auth database trigger.", {
          reference,
          name: error.name,
          status: error.status,
          code: error.code,
        });
        return sendJson(response, 500, {
          error: `Supabase rejected this request in its auth database trigger. Do not rerun migrations based on this message alone; check the trigger and server logs. Reference: ${reference}.`,
          reference,
        });
      }
      console.error("Could not create a pending school account.", {
        name: error.name,
        status: error.status,
        code: error.code,
        message: error.message.replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[redacted-email]"),
      });
      return sendJson(response, 400, { error: "Supabase could not create the school request. Check the server logs for details." });
    }
    if (!data.user) return sendJson(response, 500, { error: "Supabase did not return the school request account." });
    return sendJson(response, 202, { ok: true, schoolName: school.name });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown server error.";
    console.error("School registration request failed.", message);
    return sendJson(response, 500, { error: `School registration is unavailable: ${message}` });
  }
}
