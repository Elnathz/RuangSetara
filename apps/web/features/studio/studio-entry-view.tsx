"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  InputField,
  LoadingState,
  TextareaField,
} from "@/components/ui"
import { getLearningContextMeta } from "@/features/live/contracts"
import {
  formatDurationHuman,
  formatFileSizeMb,
  type StudioAssetStatus,
} from "./contracts"
import {
  buildStudioLoginRedirectHref,
  deleteStudioAsset,
  formatStudioDateLabel,
  getStudioDisplayStatusMeta,
  listStudioAssetsPage,
  patchStudioAsset,
  retryStudioAsset,
  validateStudioMetadataInput,
  type ServerStudioAssetDetail,
  type ServerStudioAssetListItem,
} from "./studio-api"
import { StudioProcessingModal } from "./studio-processing-modal"

type CollectionStatusFilter =
  | "all"
  | "ready"
  | "processing"
  | "queued"
  | "failed"

const FILTER_OPTIONS: ReadonlyArray<{
  id: CollectionStatusFilter
  label: string
}> = [
  { id: "all", label: "Semua" },
  { id: "ready", label: "Siap diputar" },
  { id: "processing", label: "Diproses" },
  { id: "queued", label: "Menunggu" },
  { id: "failed", label: "Gagal" },
]

export function StudioEntryView() {
  const router = useRouter()

  const [query, setQuery] = useState("")
  const [debouncedQuery, setDebouncedQuery] = useState("")
  const [filter, setFilter] = useState<CollectionStatusFilter>("all")
  const [reloadNonce, setReloadNonce] = useState(0)

  const [assets, setAssets] = useState<ServerStudioAssetListItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const loadMoreControllerRef = useRef<AbortController | null>(null)

  // Edit metadata dialog (PATCH /api/v1/studio/assets/[id])
  const [editTarget, setEditTarget] = useState<ServerStudioAssetListItem | null>(
    null
  )
  const [editTitle, setEditTitle] = useState("")
  const [editTopic, setEditTopic] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)

  // Delete confirmation dialog (DELETE /api/v1/studio/assets/[id])
  const [deleteTarget, setDeleteTarget] =
    useState<ServerStudioAssetListItem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Processing status popup modal (Figma 07b / 639:967)
  const [statusModalAsset, setStatusModalAsset] =
    useState<ServerStudioAssetListItem | null>(null)

  // Retry busy tracking
  const [retryingId, setRetryingId] = useState<string | null>(null)

  const [actionNotice, setActionNotice] = useState<{
    tone: "info" | "success" | "warning" | "error"
    title: string
    description: string
  } | null>(null)

  // Debounce search input without synchronous setState in effect
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const requestKey = `${filter}|${debouncedQuery}|${reloadNonce}`
  const isInitialLoading = loadedKey === null && !loadError
  const isRefreshing = loadedKey !== null && loadedKey !== requestKey

  useEffect(() => {
    loadMoreControllerRef.current?.abort()
    loadMoreControllerRef.current = null

    const controller = new AbortController()
    const apiStatus: StudioAssetStatus | "" = filter === "all" ? "" : filter

    void listStudioAssetsPage(
      { search: debouncedQuery, status: apiStatus },
      { signal: controller.signal }
    ).then((res) => {
      if (controller.signal.aborted || (!res.ok && res.code === "ABORTED")) {
        return
      }
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(buildStudioLoginRedirectHref("/studio"))
          return
        }
        setLoadError(res.message)
        setNextCursor(null)
        setLoadingMore(false)
        setLoadMoreError(null)
        setLoadedKey(requestKey)
        return
      }
      setAssets(res.data.assets)
      setNextCursor(res.data.nextCursor)
      setLoadingMore(false)
      setLoadMoreError(null)
      setLoadError(null)
      setLoadedKey(requestKey)
    })

    return () => {
      controller.abort()
      loadMoreControllerRef.current?.abort()
      loadMoreControllerRef.current = null
    }
  }, [debouncedQuery, filter, reloadNonce, requestKey, router])

  async function handleLoadMore() {
    if (!nextCursor || loadingMore || isRefreshing) return
    loadMoreControllerRef.current?.abort()
    const controller = new AbortController()
    loadMoreControllerRef.current = controller
    const apiStatus: StudioAssetStatus | "" = filter === "all" ? "" : filter

    setLoadingMore(true)
    setLoadMoreError(null)

    const res = await listStudioAssetsPage(
      { search: debouncedQuery, status: apiStatus, cursor: nextCursor },
      { signal: controller.signal }
    )

    if (controller.signal.aborted || (!res.ok && res.code === "ABORTED")) {
      return
    }
    if (loadMoreControllerRef.current === controller) {
      loadMoreControllerRef.current = null
    }
    setLoadingMore(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildStudioLoginRedirectHref("/studio"))
        return
      }
      setLoadMoreError(res.message)
      return
    }

    setAssets((prev) => {
      const seen = new Set(prev.map((item) => item.asset_id))
      const appended = res.data.assets.filter((item) => !seen.has(item.asset_id))
      return [...prev, ...appended]
    })
    setNextCursor(res.data.nextCursor)
  }

  function handleRetryLoad() {
    setLoadError(null)
    setReloadNonce((prev) => prev + 1)
  }

  function openEditDialog(asset: ServerStudioAssetListItem) {
    setEditTarget(asset)
    setEditTitle(asset.title)
    setEditTopic(asset.topic ?? "")
    setEditDescription(asset.description ?? "")
    setEditError(null)
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editTarget) return
    setEditError(null)

    const validated = validateStudioMetadataInput({
      title: editTitle,
      topic: editTopic,
      description: editDescription,
    })
    if (!validated.ok) {
      setEditError(validated.message)
      return
    }

    setEditSaving(true)
    const res = await patchStudioAsset(editTarget.asset_id, validated.data)
    setEditSaving(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildStudioLoginRedirectHref("/studio"))
        return
      }
      setEditError(res.message)
      return
    }

    setAssets((prev) => {
      const updated = prev.find((item) => item.asset_id === editTarget.asset_id)
      if (!updated) return prev
      const nextItem: ServerStudioAssetListItem = {
        ...updated,
        title: res.data.title,
        topic: res.data.topic,
        description: res.data.description,
        updated_at: res.data.updated_at,
      }
      return [
        nextItem,
        ...prev.filter((item) => item.asset_id !== editTarget.asset_id),
      ]
    })
    setActionNotice({
      tone: "success",
      title: "Informasi materi diperbarui",
      description: `Perubahan untuk "${res.data.title}" berhasil disimpan.`,
    })
    setEditTarget(null)
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError(null)

    const res = await deleteStudioAsset(deleteTarget.asset_id)
    setDeleting(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildStudioLoginRedirectHref("/studio"))
        return
      }
      setDeleteError(res.message)
      return
    }

    const deletedTitle = deleteTarget.title
    setAssets((prev) =>
      prev.filter((item) => item.asset_id !== deleteTarget.asset_id)
    )
    setDeleteTarget(null)
    setActionNotice({
      tone: "info",
      title: "Materi dihapus dari koleksi",
      description: `"${deletedTitle}" telah dihapus dari koleksi pribadi Anda.`,
    })
  }

  async function handleRetryAsset(asset: ServerStudioAssetListItem) {
    if (!asset.can_retry || retryingId) return
    setActionNotice(null)
    setRetryingId(asset.asset_id)
    const res = await retryStudioAsset(asset.asset_id)
    setRetryingId(null)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildStudioLoginRedirectHref("/studio"))
        return
      }
      setActionNotice({
        tone: "error",
        title: "Belum dapat memulai proses ulang",
        description:
          res.status === 404
            ? "Endpoint proses ulang Studio belum tersedia pada server ini."
            : res.message,
      })
      return
    }

    setAssets((prev) =>
      prev.map((item) =>
        item.asset_id === asset.asset_id
          ? { ...item, status: res.data.status, can_retry: false }
          : item
      )
    )
    setActionNotice({
      tone: "success",
      title: "Pemrosesan ulang dijadwalkan",
      description: `"${asset.title}" kembali masuk antrean pemrosesan Studio.`,
    })
  }

  function handleProcessingModalUpdated(updated: ServerStudioAssetDetail) {
    setAssets((prev) =>
      prev.map((item) =>
        item.asset_id === updated.asset_id
          ? {
              ...item,
              status: updated.status,
              duration_ms: updated.duration_ms,
              can_retry: updated.can_retry,
              updated_at: updated.updated_at,
            }
          : item
      )
    )
  }

  const hasActiveFilter = filter !== "all" || debouncedQuery.length > 0

  return (
    <AppShell
      title="Koleksi Materi"
      breadcrumb="Studio / Koleksi Materi"
      hidePageHeader
      activeNav="/studio"
    >
      <div className="space-y-6">
        {/* Header matching Figma 497:1189 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[26px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
              Koleksi Materi
            </h1>
            <p className="text-[13px] leading-relaxed text-[#5c5c66]">
              Semua video &amp; audio tersimpan pribadi. Hanya akun Anda yang dapat membukanya.
            </p>
          </div>

          <Link
            href="/studio/upload"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#9312aa] px-5 text-[12px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/app/icon-plus.svg"
              alt=""
              aria-hidden="true"
              width={16}
              height={16}
              className="h-4 w-4 shrink-0"
            />
            <span>Olah materi baru</span>
          </Link>
        </header>

        {actionNotice ? (
          <Alert
            tone={actionNotice.tone}
            title={actionNotice.title}
            description={actionNotice.description}
          />
        ) : null}

        {/* Search & Filter Row matching Figma 497:1195 */}
        <section
          aria-label="Cari dan saring koleksi materi"
          className="flex flex-col gap-3 md:flex-row md:items-center"
        >
          <div className="min-w-0 flex-1">
            <label htmlFor="studio-collection-search" className="sr-only">
              Cari judul materi atau topik
            </label>
            <input
              id="studio-collection-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari judul materi atau topik..."
              className="min-h-11 w-full rounded-full border border-transparent bg-white px-4 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] shadow-[0_2px_6px_rgba(36,18,54,0.04)] transition-colors focus:border-[#9312aa] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
            />
          </div>

          <div
            role="group"
            aria-label="Filter status materi Studio"
            className="flex flex-wrap items-center gap-2"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = filter === option.id
              const labelText =
                option.id === "all" && filter === "all" && !isInitialLoading
                  ? `Semua (${assets.length}${nextCursor ? "+" : ""})`
                  : option.label
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(option.id)}
                  className={[
                    "min-h-11 rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                    active
                      ? "bg-[#f8dcff] text-[#6f0d82]"
                      : "bg-white text-[#52525b] hover:bg-[#fdf4ff] hover:text-[#1e1e24]",
                  ].join(" ")}
                >
                  {labelText}
                </button>
              )
            })}
          </div>
        </section>

        {isRefreshing ? (
          <p role="status" className="text-[12px] font-medium text-[#6b6b76]">
            Memperbarui daftar koleksi Studio...
          </p>
        ) : null}

        {/* Collection Grid matching Figma 497:1206 / 497:1207 */}
        {isInitialLoading ? (
          <LoadingState label="Memuat koleksi materi Studio..." rows={4} />
        ) : loadError ? (
          <ErrorState
            title="Gagal memuat koleksi Studio"
            description={loadError}
            onRetry={handleRetryLoad}
          />
        ) : assets.length === 0 && !nextCursor ? (
          hasActiveFilter ? (
            <EmptyState
              title="Tidak ada materi yang cocok"
              description="Ubah kata kunci pencarian atau pilih filter status lain untuk melihat koleksi materi Anda."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("")
                    setDebouncedQuery("")
                    setFilter("all")
                  }}
                >
                  Atur ulang filter
                </Button>
              }
            />
          ) : (
            <EmptyState
              title="Koleksi Studio Anda masih kosong"
              description="Unggah video MP4 atau audio MP3/WAV berbahasa Indonesia (maks. 150 MB dan 10 menit) untuk membuat subtitle dan visual BISINDO."
              action={
                <Link
                  href="/studio/upload"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                >
                  Olah materi pertama
                </Link>
              }
            />
          )
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {assets.map((asset) => {
              const statusMeta = getStudioDisplayStatusMeta(asset.status)
              const contextMeta = getLearningContextMeta(asset.context_id)
              const mediaKind = asset.source_format === "MP4" ? "VIDEO" : "AUDIO"
              const isDeleting = asset.status === "deleting"
              const durationText =
                typeof asset.duration_ms === "number" && asset.duration_ms > 0
                  ? formatDurationHuman(asset.duration_ms / 1000)
                  : null

              return (
                <article
                  key={asset.asset_id}
                  className="flex min-w-0 flex-col justify-between gap-3.5 rounded-[20px] bg-white p-5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
                >
                  <div className="space-y-3.5">
                    {/* Thumbnail card matching Figma Thumb */}
                    <div
                      className={`flex h-[120px] flex-col justify-between rounded-[14px] px-3.5 py-3 ${statusMeta.thumbBgClass}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#1e1e24]">
                          {mediaKind} · {asset.source_format}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-full bg-white/90 px-2.5 py-0.5 text-[10px] font-semibold text-[#6f0d82]">
                          Konteks: {contextMeta.shortLabel}
                        </span>
                        {asset.topic ? (
                          <span className="truncate rounded-full bg-white/90 px-2.5 py-0.5 text-[10px] font-semibold text-[#52525b]">
                            {asset.topic}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="min-w-0 space-y-1">
                      <h2 className="truncate text-[15px] font-bold text-[#1e1e24]">
                        {asset.title}
                      </h2>
                      <p className="truncate text-[12px] text-[#6b6b76]">
                        {durationText ? `${durationText} · ` : ""}
                        {formatFileSizeMb(asset.bytes)} ·{" "}
                        {formatStudioDateLabel(asset.created_at)}
                      </p>
                      {asset.description ? (
                        <p className="line-clamp-2 text-[12px] leading-relaxed text-[#52525b]">
                          {asset.description}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {/* Card Actions (P0 functional controls only) */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {isDeleting ? (
                      <span className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#f4f1f8] px-5 text-[12px] font-semibold text-[#52525b]">
                        Sedang dihapus...
                      </span>
                    ) : asset.status === "ready" ? (
                      <Link
                        href={`/studio/${encodeURIComponent(asset.asset_id)}`}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[12px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
                      >
                        Putar materi
                      </Link>
                    ) : asset.status === "failed" ? (
                      asset.can_retry ? (
                        <button
                          type="button"
                          disabled={retryingId === asset.asset_id}
                          onClick={() => void handleRetryAsset(asset)}
                          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-[#9312aa] bg-white px-5 text-[12px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff] disabled:opacity-60"
                        >
                          {retryingId === asset.asset_id
                            ? "Menjadwalkan..."
                            : "Coba lagi"}
                        </button>
                      ) : (
                        <Link
                          href={`/studio/${encodeURIComponent(asset.asset_id)}`}
                          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-5 text-[12px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                        >
                          Lihat detail gagal
                        </Link>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => setStatusModalAsset(asset)}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#f8dcff] px-5 text-[12px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f2c6ff]"
                      >
                        Lihat status
                      </button>
                    )}

                    {!isDeleting ? (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditDialog(asset)}
                          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null)
                            setDeleteTarget(asset)
                          }}
                          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:border-[#fca5a5] hover:bg-[#fee2e2] hover:text-[#b91c1c]"
                        >
                          Hapus
                        </button>
                      </>
                    ) : null}
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {loadMoreError ? (
          <div className="mt-4">
            <Alert
              tone="error"
              title="Gagal memuat halaman berikutnya"
              description={loadMoreError}
            />
          </div>
        ) : null}

        {nextCursor ? (
          <div className="mt-6 flex justify-center">
            <button
              type="button"
              onClick={() => void handleLoadMore()}
              disabled={loadingMore || isRefreshing}
              className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-6 text-[13px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loadingMore ? "Memuat materi lainnya..." : "Muat materi lainnya"}
            </button>
          </div>
        ) : null}
      </div>

      {/* Edit Metadata Dialog (PATCH /api/v1/studio/assets/[id]) */}
      <Dialog
        open={Boolean(editTarget)}
        onClose={() => {
          if (!editSaving) setEditTarget(null)
        }}
        title="Ubah informasi materi"
        description="Anda dapat memperbarui judul, topik, dan deskripsi materi. Konteks materi BISINDO tetap terkunci."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={editSaving}
              onClick={() => setEditTarget(null)}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="form-edit-studio-asset"
              variant="primary"
              size="sm"
              disabled={editSaving}
            >
              {editSaving ? "Menyimpan..." : "Simpan perubahan"}
            </Button>
          </>
        }
      >
        <form
          id="form-edit-studio-asset"
          onSubmit={(event) => void handleSaveEdit(event)}
          noValidate
          className="space-y-4"
        >
          {editError ? (
            <Alert
              tone="error"
              title="Gagal memperbarui materi"
              description={editError}
            />
          ) : null}

          {editTarget ? (
            <p className="rounded-xl bg-[#fdf4ff] px-3.5 py-2 text-xs font-semibold text-[#6f0d82]">
              Konteks terkunci:{" "}
              {getLearningContextMeta(editTarget.context_id).label}
            </p>
          ) : null}

          <InputField
            id="studio-edit-title"
            label="Judul materi"
            required
            maxLength={120}
            value={editTitle}
            onChange={(event) => {
              setEditTitle(event.target.value)
              if (editError) setEditError(null)
            }}
          />

          <InputField
            id="studio-edit-topic"
            label="Topik (opsional)"
            maxLength={100}
            value={editTopic}
            onChange={(event) => {
              setEditTopic(event.target.value)
              if (editError) setEditError(null)
            }}
          />

          <TextareaField
            id="studio-edit-description"
            label="Deskripsi singkat (opsional)"
            rows={3}
            maxLength={500}
            value={editDescription}
            onChange={(event) => {
              setEditDescription(event.target.value)
              if (editError) setEditError(null)
            }}
          />
        </form>
      </Dialog>

      {/* Delete Confirmation Dialog (DELETE /api/v1/studio/assets/[id]) */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null)
        }}
        title="Hapus materi dari koleksi?"
        description={
          deleteTarget
            ? `Materi "${deleteTarget.title}" akan ditandai untuk dihapus secara permanen dari koleksi pribadi Anda.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting ? "Menghapus..." : "Hapus materi"}
            </Button>
          </>
        }
      >
        {deleteError ? (
          <Alert
            tone="error"
            title="Gagal menghapus materi"
            description={deleteError}
          />
        ) : (
          <p className="text-sm leading-relaxed text-[#6b6b76]">
            Penghapusan oleh pemilik akan membatalkan pekerjaan terkait yang belum selesai dan membersihkan berkas sumber, subtitle, serta manifest gerakan.
          </p>
        )}
      </Dialog>
      {/* Processing Status Popup Modal overlaid on /studio (Figma 07b / 639:967) */}
      <StudioProcessingModal
        asset={statusModalAsset}
        onClose={() => setStatusModalAsset(null)}
        onAssetUpdated={handleProcessingModalUpdated}
        onRequestDelete={(target) => {
          setDeleteError(null)
          setDeleteTarget(target)
        }}
      />
    </AppShell>
  )
}
