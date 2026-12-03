import { authenticateUser, sendJson } from "../../server/supabase.js";
import { createProvisionedAuthUser } from "../../server/provisioning.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to create a student account." });
  }

  const body = request.body ?? {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (!emailPattern.test(email)) return sendJson(response, 400, { error: "Enter a valid student email address." });
  if (password.length < 8 || password.length > 256) return sendJson(response, 400, { error: "Use a password between 8 and 256 characters." });
  if (!displayName || displayName.length > 70) return sendJson(response, 400, { error: "Enter a student name between 1 and 70 characters." });

  try {
    const auth = await authenticateUser(request);
    if (auth.error) return sendJson(response, auth.error.status, { error: auth.error.message });
    if (auth.profile.role !== "school" || !auth.profile.school_id) {
      return sendJson(response, 403, { error: "Only a registered school can create its student accounts." });
    }

    const { data: school, error: schoolError } = await auth.serviceClient
      .from("schools")
      .select("id,registered_user_id,active")
      .eq("id", auth.profile.school_id)
      .maybeSingle();
    if (schoolError) throw schoolError;
    if (!school?.active || school.registered_user_id !== auth.profile.id) {
      return sendJson(response, 403, { error: "This school account is not active." });
    }

    const { data, error } = await createProvisionedAuthUser(auth.serviceClient, {
      email,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: displayName,
        school_id: auth.profile.school_id,
        role: "student",
      },
    }, { role: "student", schoolId: auth.profile.school_id });
    if (error) {
      if (/already|registered/i.test(error.message)) return sendJson(response, 409, { error: "An account with this email already exists." });
      console.error("Could not create a school student account.", error.message);
      return sendJson(response, 400, { error: "The student account could not be created. Check the details and try again." });
    }
    if (!data.user) return sendJson(response, 500, { error: "Supabase did not return the new student account." });
    return sendJson(response, 201, { ok: true, userId: data.user.id });
  } catch (error) {
    console.error("School student account creation endpoint failed.", error instanceof Error ? error.message : error);
    return sendJson(response, 500, { error: "Student account creation is temporarily unavailable." });
  }
}
