import {
  apiError,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

export async function POST(request: Request): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
      requestId,
    })
  }

  try {
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.auth.signOut()

    if (error) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Gagal mengakhiri sesi saat ini. Silakan coba lagi.",
        { status: 503, retryable: true, requestId }
      )
    }

    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    })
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
      "Terjadi gangguan saat memproses keluar akun.",
      { status: 500, retryable: true, requestId }
    )
  }
}
