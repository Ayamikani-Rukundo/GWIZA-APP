import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";

async function loadLocalEnvironment() {
  const path = resolve(process.cwd(), ".env.local");
  let contents;
  try {
    contents = await readFile(path, "utf8");
  } catch {
    throw new Error("Missing .env.local. Copy the provided template and add your Supabase project URL, service-role key, and administrator password.");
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
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;

if (!supabaseUrl || !serviceRoleKey || !email || !password) {
  throw new Error("Set VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ADMIN_EMAIL, and ADMIN_PASSWORD in .env.local.");
}
if (password.length < 8) {
  throw new Error("ADMIN_PASSWORD must be at least 8 characters. Change it after the first sign-in.");
}

const client = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { error: bootstrapFunctionError } = await client.rpc("provision_gwiza_admin", {
  target_user_id: null,
  admin_display_name: "GWIZA Administrator",
});
if (!bootstrapFunctionError?.message.includes("A valid account and administrator display name are required.")) {
  throw new Error("Run the latest Supabase migration before provisioning the administrator account.");
}

const { data: users, error: listError } = await client.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (listError) throw new Error(`Could not check for the administrator account: ${listError.message}`);

const existing = users.users.find((user) => user.email?.toLowerCase() === email);
let userId = existing?.id;

if (existing) {
  const { error } = await client.auth.admin.updateUserById(existing.id, {
    password,
    email_confirm: true,
    user_metadata: { ...existing.user_metadata, display_name: "GWIZA Administrator", school: null, role: "admin" },
    app_metadata: { ...existing.app_metadata, gwiza_server_provisioned: true },
  });
  if (error) throw new Error(`Could not update the administrator account: ${error.message}`);
} else {
  const { data, error } = await client.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: "GWIZA Administrator", school: null, role: "admin" },
    app_metadata: { gwiza_server_provisioned: true },
  });
  if (error) throw new Error(`Could not create the administrator account: ${error.message}`);
  userId = data.user.id;
}

if (!userId) throw new Error("Supabase did not return the administrator account ID.");

const { error: profileError } = await client.rpc("provision_gwiza_admin", {
  target_user_id: userId,
  admin_display_name: "GWIZA Administrator",
});
if (profileError) throw new Error(`The administrator account exists, but its profile could not be promoted. Run the latest SQL migration, then try again: ${profileError.message}`);

console.log("GWIZA administrator account is provisioned. Sign in and change the password in Profile & settings.");
