import { createServiceClient, sendJson } from "../server/supabase.js";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const codePattern = /^[A-Z0-9-]{8,100}$/i;

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendJson(response, 405, { error: "Use POST to create an account." });
  }

  const body = request.body ?? {};
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const school = typeof body.school === "string" ? body.school.trim() : "";
  const inviteCode = typeof body.inviteCode === "string" ? body.inviteCode.trim().toUpperCase() : "";

  if (!emailPattern.test(email)) return sendJson(response, 400, { error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 256) return sendJson(response, 400, { error: "Use a password between 8 and 256 characters." });
  if (!displayName || displayName.length > 70) return sendJson(response, 400, { error: "Enter a name between 1 and 70 characters." });
  if (school.length > 100) return sendJson(response, 400, { error: "School or community must be 100 characters or fewer." });
  if (!codePattern.test(inviteCode)) return sendJson(response, 400, { error: "Enter the psychologist invitation code from the GWIZA administrator." });

  try {
    const adminClient = createServiceClient();
    const { data: securityReady, error: readinessError } = await adminClient.rpc("gwiza_account_security_ready");
    if (readinessError || securityReady !== true) {
      if (readinessError) console.error("Psychologist registration migration is not available.", readinessError.message);
      return sendJson(response, 503, { error: "Psychologist registration is not ready yet. Apply the latest Supabase migration and try again." });
    }

    const { data: invitation, error: inviteError } = await adminClient
      .from("psychologist_invites")
      .select("id,recipient_email")
      .eq("code", inviteCode)
      .is("used_at", null)
      .maybeSingle();

    if (inviteError) {
      console.error("Could not check a psychologist invitation.", inviteError.message);
      return sendJson(response, 500, { error: "Psychologist registration is temporarily unavailable." });
    }
    if (!invitation) return sendJson(response, 400, { error: "This invitation code is invalid or has already been used." });
    if (invitation.recipient_email && invitation.recipient_email.toLowerCase() !== email) {
      return sendJson(response, 400, { error: "This invitation was issued to a different email address." });
    }

    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: displayName,
        school: school || null,
        role: "psychologist",
        psychologist_invite_code: inviteCode,
      },
    });

    if (error) {
      const message = error.message.toLowerCase();
      if (message.includes("already") || message.includes("registered")) {
        return sendJson(response, 409, { error: "An account with this email already exists. Sign in instead." });
      }
      if (message.includes("database error saving new user")) {
        return sendJson(response, 409, { error: "The invitation code was just used or is no longer valid. Ask the administrator for a new code." });
      }
      console.error("Psychologist account creation failed.", error.message);
      return sendJson(response, 400, { error: "The psychologist account could not be created. Check your details and try again." });
    }

    if (!data.user) {
      console.error("Supabase did not return a user after psychologist account creation.");
      return sendJson(response, 500, { error: "The account was not created. Please try again." });
    }

    return sendJson(response, 201, { ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown server error";
    console.error("Psychologist registration endpoint failed.", message);
    if (message.includes("not configured for server functions")) {
      return sendJson(response, 503, { error: "Set the Supabase URL, public anon key, and server-only SUPABASE_SERVICE_ROLE_KEY in Vercel." });
    }
    return sendJson(response, 500, { error: "Psychologist registration is temporarily unavailable." });
  }
}
