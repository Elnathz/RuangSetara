import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { validateLoginInput } from "@/lib/server/auth-validation"
import { authRateLimiter, extractClientIp } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
  ensureUserProfile,
} from "@/lib/server/supabase"

export async function POST(request: Request): Promise<Response> {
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

  const validated = validateLoginInput(parsedBody.value)
  if (!validated.ok) {
    return apiError("INVALID_INPUT", validated.message, {
      status: 400,
      requestId,
    })
  }

  const { email, password } = validated.data
  const rateCheck = authRateLimiter.check(
    `login:${extractClientIp(request)}:${email}`
  )
  if (!rateCheck.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Terlalu banyak percobaan masuk. Silakan coba lagi beberapa menit lagi.",
      {
        status: 429,
        retryable: true,
        requestId,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    )
  }

  try {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if (error || !data.user || !data.session) {
      if (error?.status === 429) {
        return apiError(
          "RATE_LIMITED",
          "Layanan autentikasi sedang membatasi permintaan. Coba beberapa saat lagi.",
          { status: 429, retryable: true, requestId }
        )
      }
      if (typeof error?.status === "number" && error.status >= 500) {
        return apiError(
          "PROVIDER_UNAVAILABLE",
          "Layanan autentikasi sementara tidak tersedia. Silakan coba lagi.",
          { status: 503, retryable: true, requestId }
        )
      }
      // TDD §6.1: Generic login error that never reveals whether an email is registered.
      return apiError(
        "AUTH_REQUIRED",
        "Email atau kata sandi tidak sesuai.",
        { status: 401, requestId }
      )
    }

    let displayName =
      typeof data.user.user_metadata?.display_name === "string" &&
      data.user.user_metadata.display_name.trim().length > 0
        ? data.user.user_metadata.display_name.trim().slice(0, 80)
        : "Pengguna RuangSetara"

    try {
      const profile = await ensureUserProfile(supabase, data.user, displayName)
      if (profile?.display_name) {
        displayName = profile.display_name
      }
    } catch {
      // Allow login to succeed even if profile sync retries on /api/v1/me.
    }

    return apiSuccess(
      {
        user: {
          id: data.user.id,
          email: data.user.email ?? email,
          display_name: displayName,
        },
      },
      { status: 200, requestId }
    )
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan autentikasi belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat memproses permintaan masuk.",
      { status: 500, retryable: true, requestId }
    )
  }
}
