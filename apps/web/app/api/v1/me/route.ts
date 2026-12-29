import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { validateProfilePatchInput } from "@/lib/server/auth-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
  ensureUserProfile,
  type UserProfileRecord,
} from "@/lib/server/supabase"

const PROFILE_SELECT_COLUMNS =
  "id, display_name, avatar_path, preferred_avatar, avatar_enabled, captions_enabled, avatar_size, caption_size, sound_enabled, updated_at"

export async function GET(): Promise<Response> {
  const requestId = createRequestId()

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk mengakses profil.", {
        status: 401,
        requestId,
      })
    }

    const profile = await ensureUserProfile(supabase, user)
    if (!profile) {
      return apiError(
        "RESOURCE_NOT_FOUND",
        "Profil akun tidak ditemukan.",
        { status: 404, requestId }
      )
    }

    return apiSuccess(
      {
        ...profile,
        email: user.email ?? null,
      },
      { status: 200, requestId }
    )
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan profil belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat memuat profil akun.",
      { status: 500, retryable: true, requestId }
    )
  }
}

export async function PATCH(request: Request): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
      requestId,
    })
  }

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) {
    return apiError("INVALID_INPUT", "Isi permintaan harus berupa JSON yang valid.", {
      status: 400,
      requestId,
    })
  }

  const validated = validateProfilePatchInput(parsedBody.value)
  if (!validated.ok) {
    return apiError("INVALID_INPUT", validated.message, {
      status: 400,
      requestId,
    })
  }

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk mengubah profil.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`me:patch:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak pembaruan profil. Silakan tunggu sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    await ensureUserProfile(supabase, user)

    const { data: updated, error: updateError } = await supabase
      .from("profiles")
      .update(validated.data)
      .eq("id", user.id)
      .select(PROFILE_SELECT_COLUMNS)
      .single<UserProfileRecord>()

    if (updateError || !updated) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memperbarui profil akun. Silakan coba lagi.",
        { status: 500, retryable: true, requestId }
      )
    }

    return apiSuccess(
      {
        ...updated,
        email: user.email ?? null,
      },
      { status: 200, requestId }
    )
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan profil belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat memperbarui profil akun.",
      { status: 500, retryable: true, requestId }
    )
  }
}
