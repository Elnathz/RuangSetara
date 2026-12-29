import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { validateSignupInput } from "@/lib/server/auth-validation"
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

  const validated = validateSignupInput(parsedBody.value)
  if (!validated.ok) {
    return apiError("INVALID_INPUT", validated.message, {
      status: 400,
      requestId,
    })
  }

  const { name, email, password } = validated.data
  const rateCheck = authRateLimiter.check(
    `signup:${extractClientIp(request)}:${email}`
  )
  if (!rateCheck.allowed) {
    return apiError(
      "RATE_LIMITED",
      "Terlalu banyak percobaan pendaftaran. Silakan coba lagi beberapa menit lagi.",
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
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          display_name: name,
        },
      },
    })

    if (error) {
      const normalizedMsg = error.message.toLowerCase()
      if (
        normalizedMsg.includes("already registered") ||
        normalizedMsg.includes("already exists") ||
        error.status === 422
      ) {
        return apiError(
          "CONFLICT",
          "Pendaftaran tidak dapat diproses. Periksa kembali data akun Anda.",
          { status: 409, requestId }
        )
      }
      if (error.status === 429) {
        return apiError(
          "RATE_LIMITED",
          "Layanan autentikasi sedang membatasi permintaan. Coba beberapa saat lagi.",
          { status: 429, retryable: true, requestId }
        )
      }
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan pendaftaran sementara tidak tersedia.",
        { status: 503, retryable: true, requestId }
      )
    }

    if (!data.user) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Akun belum dapat dibuat saat ini. Silakan coba lagi.",
        { status: 503, retryable: true, requestId }
      )
    }

    // Supabase returns empty identities when signup matches an existing account
    // in configurations with anti-enumeration enabled.
    if (
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
    ) {
      return apiError(
        "CONFLICT",
        "Pendaftaran tidak dapat diproses. Periksa kembali data akun Anda.",
        { status: 409, requestId }
      )
    }

    let profileDisplayName = name
    if (data.session) {
      try {
        const profile = await ensureUserProfile(supabase, data.user, name)
        if (profile?.display_name) {
          profileDisplayName = profile.display_name
        }
      } catch {
        // Trigger on_auth_user_created handles profile creation; fallback gracefully.
      }
    }

    return apiSuccess(
      {
        user: {
          id: data.user.id,
          email: data.user.email ?? email,
          display_name: profileDisplayName,
        },
        session_active: Boolean(data.session),
      },
      { status: 201, requestId }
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
      "Terjadi gangguan saat memproses pendaftaran.",
      { status: 500, retryable: true, requestId }
    )
  }
}
