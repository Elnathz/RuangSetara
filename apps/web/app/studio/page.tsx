import type { Metadata } from "next"
import { StudioEntryView } from "@/features/studio/studio-entry-view"

export const metadata: Metadata = {
  title: "RuangSetara Studio",
  description: "Unggah video atau audio untuk menghasilkan subtitle dan visual 3D BISINDO.",
}

export default function StudioPage() {
  return <StudioEntryView />
}
