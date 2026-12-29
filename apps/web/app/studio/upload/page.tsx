import type { Metadata } from "next"
import { StudioUploadView } from "@/features/studio/studio-upload-view"

export const metadata: Metadata = {
  title: "Unggah Materi · RuangSetara Studio",
  description:
    "Unggah video MP4 atau audio MP3/WAV (maks. 150 MB / 10 menit) untuk menghasilkan subtitle dan visual BISINDO.",
}

export default function StudioUploadPage() {
  return <StudioUploadView />
}
