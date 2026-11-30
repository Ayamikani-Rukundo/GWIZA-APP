import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

async function loadLocalEnvironment() {
  const path = resolve(process.cwd(), ".env.local");
  let contents;
  try {
    contents = await readFile(path, "utf8");
  } catch {
    throw new Error("Missing .env.local. Add the Supabase URL, anon key, and service-role key first.");
  }
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator < 1) continue;
    const name = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[name]) process.env[name] = value;
  }
}

await loadLocalEnvironment();

const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim();
const anonKey = process.env.VITE_SUPABASE_ANON_KEY?.trim();
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!supabaseUrl || !anonKey || !serviceRoleKey) {
  throw new Error("Set VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.");
}

const hostname = new URL(supabaseUrl).hostname;
if (!["localhost", "127.0.0.1"].includes(hostname) && process.env.GWIZA_ALLOW_REMOTE_DEMO_USERS !== "true") {
  throw new Error("Refusing to add fake users to a remote project. Point .env.local to a test project and set GWIZA_ALLOW_REMOTE_DEMO_USERS=true for this command.");
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const publicClient = createClient(supabaseUrl, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const { data: userPage, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (listError) throw new Error(`Could not check for existing demo accounts: ${listError.message}`);

const categories = [
  { role: "student", school: "Demo Secondary School" },
  { role: "teacher", school: "Demo Secondary School" },
  { role: "parent", school: null },
  { role: "other", school: null },
  { role: "psychologist", school: null },
];
const credentials = [];

for (const category of categories) {
  const email = `gwiza-demo-${category.role}@example.com`;
  const password = randomBytes(24).toString("base64url");
  const displayName = category.role === "psychologist"
    ? "DEMO Psychologist - NOT A CLINICIAN"
    : `DEMO ${category.role[0].toUpperCase()}${category.role.slice(1)}`;
  const authRole = category.role === "psychologist" ? "other" : category.role;
  const metadata = { display_name: displayName, school: category.school, role: authRole };
  const existing = userPage.users.find((user) => user.email?.toLowerCase() === email);
  let userId = existing?.id;

  if (existing) {
    const { error } = await admin.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: { ...existing.user_metadata, ...metadata },
    });
    if (error) throw new Error(`Could not refresh the ${category.role} demo account: ${error.message}`);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: metadata,
    });
    if (error) throw new Error(`Could not create the ${category.role} demo account: ${error.message}`);
    userId = data.user.id;
  }

  if (!userId) throw new Error(`Supabase did not return the ${category.role} demo account ID.`);
  const { data: profile, error: profileError } = await admin.from("profiles")
    .update({ display_name: displayName, role: authRole, school: category.school })
    .eq("id", userId)
    .select("id,role")
    .maybeSingle();
  if (profileError) throw new Error(`Could not prepare the ${category.role} demo profile: ${profileError.message}`);
  if (!profile) throw new Error(`The profile trigger did not create a ${category.role} demo profile. Run the initial Supabase migration first.`);

  if (category.role === "psychologist") {
    let { data: invite, error: inviteReadError } = await admin.from("psychologist_invites")
      .select("code")
      .eq("recipient_email", email)
      .is("used_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (inviteReadError) throw new Error(`Could not check the demo psychologist invitation: ${inviteReadError.message}`);
    if (!invite) {
      const { data, error } = await admin.from("psychologist_invites").insert({
        code: randomBytes(18).toString("hex").toUpperCase(),
        label: "DEMO ONLY - NOT A REAL PSYCHOLOGIST",
        recipient_email: email,
      }).select("code").single();
      if (error) throw new Error(`Could not create the demo psychologist invitation: ${error.message}`);
      invite = data;
    }

    const { error: signInError } = await publicClient.auth.signInWithPassword({ email, password });
    if (signInError) throw new Error(`Could not sign into the demo psychologist account: ${signInError.message}`);
    const { error: redeemError } = await publicClient.rpc("redeem_psychologist_invite", { invite_code: invite.code });
    await publicClient.auth.signOut();
    if (redeemError) throw new Error(`Could not redeem the demo psychologist invitation: ${redeemError.message}`);
  }

  credentials.push({ role: category.role, email, password });
  console.log(`Created or refreshed demo account: ${category.role} (${email})`);
}

console.log("\nCopy these one-time demo passwords into a safe place:\n");
console.log(JSON.stringify(credentials, null, 2));
console.log("\nThese are test-only accounts. Never create demo clinician accounts in production.");
