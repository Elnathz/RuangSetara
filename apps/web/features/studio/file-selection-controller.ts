import {
  validateStudioUploadFile,
  type StudioMediaFormat,
} from "./contracts"

export interface StudioFileCandidate {
  readonly name: string
  readonly size: number
  readonly type?: string
}

export interface SelectedStudioFileState<TFile extends StudioFileCandidate = File> {
  file: TFile
  name: string
  sizeBytes: number
  format: StudioMediaFormat
  durationSec: number | null
  objectUrl: string
}

export interface StudioFileSelectionError {
  title: string
  description: string
}

export interface StudioFileSelectionSnapshot<
  TFile extends StudioFileCandidate = File,
> {
  inspecting: boolean
  selectedFile: SelectedStudioFileState<TFile> | null
  fileError: StudioFileSelectionError | null
  suggestedTitle: string | null
}

export interface StudioFileSelectionControllerDeps<
  TFile extends StudioFileCandidate = File,
> {
  createObjectUrl: (file: TFile) => string
  revokeObjectUrl: (url: string) => void
  readMediaDuration: (
    objectUrl: string,
    format: StudioMediaFormat
  ) => Promise<number | null>
  isUploadBusy?: () => boolean
  onStateChange?: (snapshot: StudioFileSelectionSnapshot<TFile>) => void
}

function deriveSuggestedTitle(filename: string): string | null {
  const cleaned = filename
    .replace(/\.(mp4|mp3|wav)$/i, "")
    .replace(/[-_]+/g, " ")
    .trim()
  return cleaned ? cleaned.slice(0, 120) : null
}

/**
 * Controller pemeriksaan kandidat berkas Studio yang aman dari race condition:
 * - Memberi nomor urut monoton pada tiap pemeriksaan berkas.
 * - Mengosongkan pilihan lama & mencabut object URL sebelumnya segera saat kandidat baru dipilih.
 * - Mengabaikan hasil maupun kegagalan pemeriksaan lama sambil tetap mencabut object URL-nya.
 * - Memblokir submit selama `inspecting === true`.
 */
export function createStudioFileSelectionController<
  TFile extends StudioFileCandidate = File,
>(deps: StudioFileSelectionControllerDeps<TFile>) {
  let inspectionSeq = 0
  let disposed = false
  let activeObjectUrl: string | null = null

  let state: StudioFileSelectionSnapshot<TFile> = {
    inspecting: false,
    selectedFile: null,
    fileError: null,
    suggestedTitle: null,
  }

  function emit(next: StudioFileSelectionSnapshot<TFile>) {
    state = next
    if (!disposed) {
      deps.onStateChange?.(next)
    }
  }

  function revokeActiveObjectUrl() {
    if (activeObjectUrl) {
      const toRevoke = activeObjectUrl
      activeObjectUrl = null
      deps.revokeObjectUrl(toRevoke)
    }
  }

  async function inspectCandidateFile(
    file: TFile
  ): Promise<StudioFileSelectionSnapshot<TFile>> {
    if (disposed || deps.isUploadBusy?.()) {
      return state
    }

    const seq = ++inspectionSeq
    // Kosongkan pilihan lama & cabut object URL lama segera agar tidak pernah terunggah saat file baru diperiksa.
    revokeActiveObjectUrl()

    const initialCheck = validateStudioUploadFile({
      name: file.name,
      sizeBytes: file.size,
    })
    if (!initialCheck.ok) {
      emit({
        inspecting: false,
        selectedFile: null,
        fileError: {
          title: initialCheck.title,
          description: initialCheck.description,
        },
        suggestedTitle: null,
      })
      return state
    }

    emit({
      inspecting: true,
      selectedFile: null,
      fileError: null,
      suggestedTitle: null,
    })

    const candidateUrl = deps.createObjectUrl(file)
    let detectedDuration: number | null = null
    let metadataFailed = false

    try {
      detectedDuration = await deps.readMediaDuration(
        candidateUrl,
        initialCheck.format
      )
    } catch {
      metadataFailed = true
    }

    // Jika sudah digantikan pemilihan lebih baru atau komponen di-unmount,
    // cabut object URL kandidat lama dan abaikan hasil maupun kegagalannya.
    if (disposed || seq !== inspectionSeq) {
      deps.revokeObjectUrl(candidateUrl)
      return state
    }

    if (metadataFailed) {
      deps.revokeObjectUrl(candidateUrl)
      emit({
        inspecting: false,
        selectedFile: null,
        fileError: {
          title: "Metadata berkas tidak dapat dibaca",
          description:
            "Pastikan berkas MP4, MP3, atau WAV tidak rusak lalu pilih ulang.",
        },
        suggestedTitle: null,
      })
      return state
    }

    const fullCheck = validateStudioUploadFile({
      name: file.name,
      sizeBytes: file.size,
      durationSec: detectedDuration,
    })
    if (!fullCheck.ok) {
      deps.revokeObjectUrl(candidateUrl)
      emit({
        inspecting: false,
        selectedFile: null,
        fileError: {
          title: fullCheck.title,
          description: fullCheck.description,
        },
        suggestedTitle: null,
      })
      return state
    }

    activeObjectUrl = candidateUrl
    emit({
      inspecting: false,
      selectedFile: {
        file,
        name: file.name,
        sizeBytes: file.size,
        format: fullCheck.format,
        durationSec: detectedDuration,
        objectUrl: candidateUrl,
      },
      fileError: null,
      suggestedTitle: deriveSuggestedTitle(file.name),
    })
    return state
  }

  function getSubmissionCandidate():
    | { ok: true; selectedFile: SelectedStudioFileState<TFile> }
    | { ok: false; reason: "busy" | "inspecting" | "missing_file" } {
    if (deps.isUploadBusy?.()) {
      return { ok: false, reason: "busy" }
    }
    if (state.inspecting) {
      return { ok: false, reason: "inspecting" }
    }
    if (!state.selectedFile) {
      return { ok: false, reason: "missing_file" }
    }
    return { ok: true, selectedFile: state.selectedFile }
  }

  function dispose() {
    disposed = true
    inspectionSeq += 1
    revokeActiveObjectUrl()
  }

  return {
    inspectCandidateFile,
    getState: () => state,
    getSubmissionCandidate,
    dispose,
  }
}
