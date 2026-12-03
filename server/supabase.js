import { createClient } from "@supabase/supabase-js";

function getSupabaseUrl() {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  if (!url) throw new Error("SUPABASE_URL is not configured for server functions.");
  return url;
}

function getServiceRoleKey() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured for server functions.");
  return key;
}

function getAnonKey() {
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY;
  if (!key) throw new Error("SUPABASE_ANON_KEY is not configured for server functions.");
  return key;
}

export function createServiceClient() {
  return createClient(getSupabaseUrl(), getServiceRoleKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export function createUserClient(accessToken) {
  return createClient(getSupabaseUrl(), getAnonKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function authenticateUser(request) {
  const accessToken = getBearerToken(request);
  if (!accessToken) return { error: { status: 401, message: "Sign in to continue." } };

  const serviceClient = createServiceClient();
  const userClient = createUserClient(accessToken);
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) return { error: { status: 401, message: "Your session has expired. Sign in again." } };

  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("id,role,school_id,display_name")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile) return { error: { status: 403, message: "Your GWIZA profile is unavailable." } };

  return { authData, profile, serviceClient, userClient };
}

export async function removeUserAvatarFiles(serviceClient, userId) {
  const filePaths = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await serviceClient.storage
      .from("avatars")
      .list(userId, { limit: 1000, offset });
    if (error) throw new Error(`Could not list profile photos: ${error.message}`);
    filePaths.push(...(data ?? []).filter((file) => file.id).map((file) => `${userId}/${file.name}`));
    if (!data || data.length < 1000) break;
  }
  for (let index = 0; index < filePaths.length; index += 100) {
    const { error } = await serviceClient.storage.from("avatars").remove(filePaths.slice(index, index + 100));
    if (error) throw new Error(`Could not remove profile photos: ${error.message}`);
  }
}

export function getBearerToken(request) {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string") return null;
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] ?? null;
}

export function sendJson(response, status, body) {
  response.status(status).json(body);
}
