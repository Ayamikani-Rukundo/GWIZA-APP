import { authenticateUser, sendJson } from "../../server/supabase.js";
import { createProvisionedAuthUser } from "../../server/provisioning.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to create a psychologist account." });
  }

  const body = request.body ?? {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  if (!emailPattern.test(email)) return sendJson(response, 400, { error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 256) return sendJson(response, 400, { error: "Use a password between 8 and 256 characters." });
  if (!displayName || displayName.length > 70) return sendJson(response, 400, { error: "Enter a name between 1 and 70 characters." });

  try {
    const auth = await authenticateUser(request);
    if (auth.error) return sendJson(response, auth.error.status, { error: auth.error.message });
    if (auth.profile.role !== "admin") return sendJson(response, 403, { error: "Only the GWIZA administrator can create psychologist accounts." });

    const { data, error } = await createProvisionedAuthUser(auth.serviceClient, {
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName, role: "psychologist" },
    }, { role: "psychologist" });
    if (error) {
      if (/already|registered/i.test(error.message)) return sendJson(response, 409, { error: "An account with this email already exists." });
      console.error("Could not create a psychologist account.", error.message);
      return sendJson(response, 400, { error: "The psychologist account could not be created. Check the details and try again." });
    }
    if (!data.user) return sendJson(response, 500, { error: "Supabase did not return the new psychologist account." });
    return sendJson(response, 201, { ok: true, userId: data.user.id });
  } catch (error) {
    console.error("Psychologist account creation endpoint failed.", error instanceof Error ? error.message : error);
    return sendJson(response, 500, { error: "Psychologist account creation is temporarily unavailable." });
  }
}
