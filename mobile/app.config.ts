import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExpoConfig } from "expo/config";

function getLocalValues() {
  const file = resolve(process.cwd(), "..", ".env.local");
  if (!existsSync(file)) return {};
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const splitAt = line.indexOf("=");
    if (splitAt < 1 || line.trimStart().startsWith("#")) continue;
    values[line.slice(0, splitAt).trim()] = line.slice(splitAt + 1).trim().replace(/^["']|["']$/g, "");
  }
  return values;
}

const localValues = getLocalValues();

export default ({ config }: { config: ExpoConfig }): ExpoConfig => ({
  ...config,
  extra: {
    ...config.extra,
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL || localValues.VITE_SUPABASE_URL || config.extra?.supabaseUrl || "",
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || localValues.VITE_SUPABASE_ANON_KEY || config.extra?.supabaseAnonKey || "",
  },
});
