import { createServerClient } from "@supabase/ssr"
import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js"
import { cookies } from "next/headers"

export class SupabaseConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SupabaseConfigError"
  }
}

export interface UserProfileRecord {
  id: string
  display_name: string
  avatar_path: string | null
  preferred_avatar: "character_1" | "character_2"
  avatar_enabled: boolean
  captions_enabled: boolean
  avatar_size: 1 | 2
  caption_size: 1 | 2
  sound_enabled: boolean
  updated_at: string
}

const PROFILE_SELECT_COLUMNS =
  "id, display_name, avatar_path, preferred_avatar, avatar_enabled, captions_enabled, avatar_size, caption_size, sound_enabled, updated_at"

function getSupabasePublicEnv(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL?.trim()
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim()

  if (!url || !key) {
    throw new SupabaseConfigError(
      "SUPABASE_URL dan SUPABASE_PUBLISHABLE_KEY belum dikonfigurasi pada server."
    )
  }

  return { url, key }
}

function getSupabaseAdminEnv(): { url: string; secretKey: string } {
  const url = process.env.SUPABASE_URL?.trim()
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim()

  if (!url || !secretKey) {
    throw new SupabaseConfigError(
      "SUPABASE_URL dan SUPABASE_SECRET_KEY belum dikonfigurasi pada server."
    )
  }

  return { url, secretKey }
}

export function createSupabaseAdminClient(): SupabaseClient {
  const { url, secretKey } = getSupabaseAdminEnv()
  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  })
}

export function shouldUseSecureCookies(): boolean {
  const appUrl = process.env.APP_URL?.trim().toLowerCase() ?? ""
  if (appUrl.startsWith("https://")) return true
  if (appUrl.startsWith("http://localhost") || appUrl.startsWith("http://127.0.0.1")) {
    return false
  }
  return process.env.NODE_ENV === "production"
}

export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const { url, key } = getSupabasePublicEnv()
  const cookieStore = await cookies()
  const secure = shouldUseSecureCookies()

  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, {
              ...options,
              httpOnly: true,
              sameSite: "lax",
              secure,
              path: "/",
            })
          }
        } catch {
          // Ignored when called from a Server Component where mutating cookies is disallowed.
        }
      },
    },
  })
}

export async function ensureUserProfile(
  supabase: SupabaseClient,
  user: User,
  fallbackDisplayName?: string
): Promise<UserProfileRecord | null> {
  const { data: existing, error: selectError } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT_COLUMNS)
    .eq("id", user.id)
    .maybeSingle<UserProfileRecord>()

  if (selectError) {
    throw selectError
  }
  if (existing) {
    return existing
  }

  const metadataName =
    typeof user.user_metadata?.display_name === "string"
      ? user.user_metadata.display_name.trim()
      : ""
  const safeName =
    (fallbackDisplayName?.trim() || metadataName || "Pengguna RuangSetara").slice(
      0,
      80
    )

  const { data: created, error: upsertError } = await supabase
    .from("profiles")
    .upsert(
      { id: user.id, display_name: safeName },
      { onConflict: "id", ignoreDuplicates: false }
    )
    .select(PROFILE_SELECT_COLUMNS)
    .single<UserProfileRecord>()

  if (upsertError) {
    throw upsertError
  }

  return created
}
