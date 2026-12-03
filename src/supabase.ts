import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
    })
  : null;

export type AppRole = "student" | "school" | "pending_school" | "psychologist" | "admin";

export interface Profile {
  id: string;
  display_name: string;
  role: AppRole;
  school: string | null;
  school_id?: string | null;
  avatar_url: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  title: string | null;
  kind: "direct" | "group" | "anonymous";
  created_at: string;
  created_by?: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  sender_alias?: string | null;
  body: string;
  created_at: string;
  edited_at?: string | null;
  is_forwarded?: boolean;
  reply_to_id?: string | null;
  profiles?: Pick<Profile, "display_name" | "avatar_url"> | null;
}

export interface MessageReaction {
  message_id: string;
  emoji: string;
  reaction_count: number;
  reacted_by_me: boolean;
}

export interface MessageDelivery {
  message_id: string;
  recipient_count: number;
  read_count: number;
}

export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
