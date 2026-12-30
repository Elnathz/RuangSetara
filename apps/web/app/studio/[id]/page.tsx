import type { Metadata } from "next"
import { StudioPlayerView } from "@/features/studio/studio-player-view"

export const metadata: Metadata = {
  title: "Pemutar Aksesibel · RuangSetara Studio",
  description:
    "Putar ulang materi video atau audio dengan subtitle Bahasa Indonesia dan slot avatar 3D BISINDO.",
}

interface StudioAssetPageProps {
  params: Promise<{ id: string }>
}

export default async function StudioAssetPage({ params }: StudioAssetPageProps) {
  const { id } = await params
  const decodedId = decodeURIComponent(id)
  return <StudioPlayerView key={decodedId} assetId={decodedId} />
}
