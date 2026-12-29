import type { Metadata } from "next"
import { AvatarPreviewView } from "@/features/avatar/avatar-preview-view"

export const metadata: Metadata = {
  title: "Pratinjau Avatar 3D · RuangSetara",
  description:
    "Uji pemutar avatar 3D BISINDO VRM 1.0, kontrol ukuran, dan fallback subtitle RuangSetara.",
}

export default function AvatarPreviewPage() {
  return <AvatarPreviewView />
}
