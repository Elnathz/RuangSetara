import { apiError, createRequestId } from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import {
  evaluateStudioMediaAccess,
  proxyStudioMediaFromAi,
  type StudioMediaAssetRow,
} from "@/lib/server/studio-media"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

async function handleStudioMediaRequest(
  request: Request,
  context: { params: Promise<{ id: string }> },
  method: "GET" | "HEAD"
): Promise<Response> {
  const requestId = createRequestId()
  const { id } = await context.params

  if (!isValidUuid(id)) {
    return apiError("INVALID_INPUT", "ID materi Studio tidak valid.", {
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
      return apiError(
        "AUTH_REQUIRED",
        "Silakan masuk untuk memutar berkas materi Studio.",
        { status: 401, requestId }
      )
    }

    // Re-check ownership, soft-delete, and verified status on every request (including Range seeks).
    const { data: asset, error: assetError } = await supabase
      .from("studio_assets")
      .select(
        "id, owner_id, status, source_key, source_format, source_verified_at, deleted_at"
      )
      .eq("id", id)
      .eq("owner_id", user.id)
      .is("deleted_at", null)
      .maybeSingle<StudioMediaAssetRow>()

    if (assetError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memeriksa akses berkas materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    const decision = evaluateStudioMediaAccess(asset)
    if (!decision.ok) {
      return apiError(decision.code, decision.message, {
        status: decision.status,
        retryable: decision.retryable,
        requestId,
      })
    }

    return await proxyStudioMediaFromAi({
      sourceKey: decision.sourceKey,
      method,
      rangeHeader: request.headers.get("range"),
      requestId,
      config: {
        signal: request.signal,
      },
    })
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat memuat berkas media Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  return handleStudioMediaRequest(request, context, "GET")
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  return handleStudioMediaRequest(request, context, "HEAD")
}
