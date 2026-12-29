"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMemo, useState, useSyncExternalStore } from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, Button, Dialog, EmptyState } from "@/components/ui"
import { getLearningContextMeta } from "@/features/live/contracts"
import {
  STUDIO_STAGE_LABELS,
  STUDIO_STAGE_ORDER,
  STUDIO_STATUS_META,
  formatDurationHuman,
  formatFileSizeMb,
  isActiveStudioStatus,
  type StudioPreviewAsset,
} from "./contracts"
import {
  advanceStudioPreviewAssetToReady,
  canRetryStudioAsset,
  getServerStudioPreviewAssetsSnapshot,
  getStudioPreviewAssetsSnapshot,
  isStudioPreviewStorageDegraded,
  removeStudioPreviewAsset,
  retryStudioPreviewAsset,
  subscribeStudioPreviewAssets,
} from "./preview-studio-store"

type CollectionFilter = "all" | "ready" | "in_progress" | "failed"

export function StudioEntryView() {
  const router = useRouter()
  const assets = useSyncExternalStore(
    subscribeStudioPreviewAssets,
    getStudioPreviewAssetsSnapshot,
    getServerStudioPreviewAssetsSnapshot
  )

  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<CollectionFilter>("all")
  const [deleteTarget, setDeleteTarget] = useState<StudioPreviewAsset | null>(
    null
  )
  const [statusTargetId, setStatusTargetId] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<{
    tone: "info" | "success" | "warning"
    title: string
    description: string
  } | null>(null)

  const statusTarget = useMemo(
    () => assets.find((item) => item.id === statusTargetId) ?? null,
    [assets, statusTargetId]
  )

  const counts = useMemo(() => {
    return {
      all: assets.length,
      ready: assets.filter((item) => item.status === "ready").length,
      in_progress: assets.filter((item) => isActiveStudioStatus(item.status))
        .length,
      failed: assets.filter((item) => item.status === "failed").length,
    }
  }, [assets])

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assets.filter((asset) => {
      const matchFilter =
        filter === "all" ||
        (filter === "ready" && asset.status === "ready") ||
        (filter === "in_progress" && isActiveStudioStatus(asset.status)) ||
        (filter === "failed" && asset.status === "failed")
      if (!matchFilter) return false
      if (!q) return true
      const contextLabel = getLearningContextMeta(asset.contextId).label.toLowerCase()
      return (
        asset.title.toLowerCase().includes(q) ||
        asset.topic.toLowerCase().includes(q) ||
        contextLabel.includes(q)
      )
    })
  }, [assets, filter, query])

  function handleConfirmDelete() {
    if (!deleteTarget) return
    const removedTitle = deleteTarget.title
    removeStudioPreviewAsset(deleteTarget.id)
    setDeleteTarget(null)
    setActionNotice({
      tone: "info",
      title: "Materi dihapus dari daftar pratinjau",
      description: `"${removedTitle}" sudah dihapus dari koleksi lokal.`,
    })
  }

  function handleRetryAsset(asset: StudioPreviewAsset) {
    const ok = retryStudioPreviewAsset(asset.id)
    if (ok) {
      setActionNotice({
        tone: "success",
        title: "Pemrosesan ulang dimulai (pratinjau)",
        description: `"${asset.title}" kembali masuk pemrosesan dari tahap memeriksa sumber.`,
      })
    } else {
      setActionNotice({
        tone: "warning",
        title: "Materi belum dapat dicoba ulang",
        description:
          "Pastikan tidak ada proses aktif lain di akun Anda dan kegagalan bersifat sementara.",
      })
    }
  }

  function handleSimulateReady(asset: StudioPreviewAsset) {
    advanceStudioPreviewAssetToReady(asset.id)
    setStatusTargetId(null)
    router.push(`/studio/${encodeURIComponent(asset.id)}`)
  }

  const storageDegraded = isStudioPreviewStorageDegraded()

  return (
    <AppShell
      title="Koleksi Materi Pribadi"
      breadcrumb="Studio / Koleksi Pribadi"
      hidePageHeader
      activeNav="/studio"
      actions={
        <Link
          href="/studio/upload"
          className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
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
      }
    >
      <div className="space-y-6">
        {/* Header matching Figma 497:1189 */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[26px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
              Koleksi Materi Pribadi
            </h1>
            <p className="text-[13px] leading-relaxed text-[#6b6b76]">
              Semua video dan audio tersimpan pribadi. Hanya akun Anda yang dapat membukanya.
            </p>
          </div>

          <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-3.5 py-1.5 text-[11px] font-semibold text-[#4a4300]">
            Batas: 150 MB / 10 menit per file
          </span>
        </header>

        <Alert
          tone="info"
          title="Mode pratinjau lokal RuangSetara Studio"
          description="Daftar materi dan status pemrosesan di bawah memakai data contoh lokal di browser sampai sambungan API S2-05 dan worker S2-11 aktif."
        />

        {storageDegraded ? (
          <Alert
            tone="warning"
            title="Penyimpanan lokal browser penuh"
            description="Perubahan koleksi Studio tetap aktif selama tab ini terbuka, tetapi belum tersimpan permanen ke localStorage."
          />
        ) : null}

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
              Cari judul materi, topik, atau konteks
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
            {(
              [
                { id: "all" as const, label: `Semua (${counts.all})` },
                { id: "ready" as const, label: `Siap diputar (${counts.ready})` },
                {
                  id: "in_progress" as const,
                  label: `Diproses (${counts.in_progress})`,
                },
                { id: "failed" as const, label: `Gagal (${counts.failed})` },
              ] as const
            ).map((option) => {
              const active = filter === option.id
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
                  {option.label}
                </button>
              )
            })}
          </div>
        </section>

        {/* Collection Grid matching Figma 497:1206 / 497:1207 */}
        {assets.length === 0 ? (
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
        ) : filteredAssets.length === 0 ? (
          <EmptyState
            title="Tidak ada materi yang cocok"
            description="Ubah kata kunci pencarian atau pilih filter status lain untuk melihat koleksi materi Anda."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("")
                  setFilter("all")
                }}
              >
                Atur ulang filter
              </Button>
            }
          />
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {filteredAssets.map((asset) => {
              const statusMeta = STUDIO_STATUS_META[asset.status]
              const contextMeta = getLearningContextMeta(asset.contextId)
              const canRetry = canRetryStudioAsset(asset, assets)
              const stageLabel =
                asset.job?.stage ? STUDIO_STAGE_LABELS[asset.job.stage] : null

              return (
                <article
                  key={asset.id}
                  className="flex min-w-0 flex-col justify-between gap-3.5 rounded-[20px] bg-white p-5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
                >
                  <div className="space-y-3.5">
                    {/* Thumbnail card matching Figma Thumb */}
                    <div
                      className={`flex h-[120px] flex-col justify-between rounded-[14px] px-3.5 py-3 ${statusMeta.thumbBgClass}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#1e1e24]">
                          {asset.mediaKind} · {asset.format}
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
                        {asset.status === "processing" && stageLabel ? (
                          <span className="truncate rounded-full bg-white/90 px-2.5 py-0.5 text-[10px] font-semibold text-[#1d4ed8]">
                            Tahap: {stageLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="min-w-0 space-y-1">
                      <h2 className="truncate text-[15px] font-bold text-[#1e1e24]">
                        {asset.title}
                      </h2>
                      {asset.status === "failed" && asset.errorMessage ? (
                        <p className="text-[12px] font-medium leading-relaxed text-[#b91c1c]">
                          {asset.errorMessage}
                        </p>
                      ) : (
                        <p className="truncate text-[12px] text-[#6b6b76]">
                          {formatDurationHuman(asset.durationSec)} ·{" "}
                          {formatFileSizeMb(asset.sizeBytes)} ·{" "}
                          {asset.createdLabel}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Card Actions (P0 functional controls only) */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {asset.status === "ready" ? (
                      <Link
                        href={`/studio/${encodeURIComponent(asset.id)}`}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[12px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
                      >
                        Putar materi
                      </Link>
                    ) : asset.status === "processing" ? (
                      <button
                        type="button"
                        onClick={() => setStatusTargetId(asset.id)}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#f8dcff] px-5 text-[12px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f2c6ff]"
                      >
                        Lihat status
                      </button>
                    ) : asset.status === "queued" || asset.status === "uploading" ? (
                      <button
                        type="button"
                        onClick={() => setStatusTargetId(asset.id)}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-5 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
                      >
                        {asset.queuePosition
                          ? `Antrean #${asset.queuePosition} · Status`
                          : "Lihat status"}
                      </button>
                    ) : canRetry ? (
                      <button
                        type="button"
                        onClick={() => handleRetryAsset(asset)}
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-[#9312aa] bg-white px-5 text-[12px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                      >
                        Coba lagi
                      </button>
                    ) : (
                      <Link
                        href="/studio/upload"
                        className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-5 text-[12px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                      >
                        Unggah file baru
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(asset)}
                      className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:border-[#fca5a5] hover:bg-[#fee2e2] hover:text-[#b91c1c]"
                    >
                      Hapus
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* Processing / Queue Status Dialog matching studio-v1.md 5-stage pipeline */}
      <Dialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTargetId(null)}
        title={statusTarget ? `Status pemrosesan: ${statusTarget.title}` : "Status pemrosesan"}
        description="Ringkasan tahap sesuai kontrak Studio v1. Maksimal 1 proses aktif per akun pada satu waktu."
        footer={
          statusTarget ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStatusTargetId(null)}
              >
                Tutup
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => handleSimulateReady(statusTarget)}
              >
                Simulasikan selesai &amp; buka pemutar
              </Button>
            </>
          ) : undefined
        }
      >
        {statusTarget ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 font-semibold ${STUDIO_STATUS_META[statusTarget.status].badgeClass}`}
              >
                {STUDIO_STATUS_META[statusTarget.status].label}
              </span>
              <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-3 py-1 font-semibold text-[#6f0d82]">
                Konteks terkunci: {getLearningContextMeta(statusTarget.contextId).label}
              </span>
            </div>

            <ol className="space-y-2">
              {STUDIO_STAGE_ORDER.map((stage, idx) => {
                const currentIdx = statusTarget.job?.stage
                  ? STUDIO_STAGE_ORDER.indexOf(statusTarget.job.stage)
                  : -1
                const done = currentIdx > idx
                const active = currentIdx === idx
                return (
                  <li
                    key={stage}
                    className={[
                      "flex items-center justify-between gap-2 rounded-[12px] px-3.5 py-2.5 text-[12px]",
                      active
                        ? "bg-[#f8dcff] font-bold text-[#6f0d82]"
                        : done
                          ? "bg-[#dcfce7] font-semibold text-[#15803d]"
                          : "bg-[#f7f7fa] text-[#6b6b76]",
                    ].join(" ")}
                  >
                    <span>
                      {idx + 1}. {STUDIO_STAGE_LABELS[stage]}
                    </span>
                    <span className="text-[11px]">
                      {active ? "Berjalan" : done ? "Selesai" : "Menunggu"}
                    </span>
                  </li>
                )
              })}
            </ol>

            <p className="text-[12px] leading-relaxed text-[#6b6b76]">
              Pada mode pratinjau lokal ini, Anda dapat klik tombol di bawah untuk mensimulasikan hasil siap diputar dan mencoba halaman Pemutar Aksesibel.
            </p>
          </div>
        ) : null}
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Hapus materi dari koleksi?"
        description={
          deleteTarget
            ? `Materi "${deleteTarget.title}" akan dihapus dari daftar koleksi lokal ini.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteTarget(null)}
            >
              Batal
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmDelete}>
              Hapus materi
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#6b6b76]">
          Pada versi terintegrasi, penghapusan oleh pemilik akan membatalkan pekerjaan terkait dan membersihkan berkas sumber, subtitle, serta manifest gerakan.
        </p>
      </Dialog>
    </AppShell>
  )
}
