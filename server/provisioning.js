import { randomUUID } from "node:crypto";

const provisioningTable = "gwiza_server_provisioning_intents";

async function removeProvisioningIntent(serviceClient, id) {
  const { error } = await serviceClient
    .from(provisioningTable)
    .delete()
    .eq("id", id);
  if (error) {
    console.error("Could not remove a failed server provisioning intent.", {
      id,
      code: error.code,
      message: error.message,
    });
  }
}

export async function createProvisionedAuthUser(serviceClient, attributes, { role, schoolId = null }) {
  const email = typeof attributes.email === "string" ? attributes.email.trim().toLowerCase() : "";
  if (!email) throw new Error("A valid email is required for server account provisioning.");

  const id = randomUUID();
  const { error: intentError } = await serviceClient
    .from(provisioningTable)
    .insert({ id, email, role, school_id: schoolId });
  if (intentError) throw new Error(`Could not create a server provisioning intent: ${intentError.message}`);

  try {
    const result = await serviceClient.auth.admin.createUser({ ...attributes, id });
    if (result.error) await removeProvisioningIntent(serviceClient, id);
    return result;
  } catch (error) {
    await removeProvisioningIntent(serviceClient, id);
    throw error;
  }
}
