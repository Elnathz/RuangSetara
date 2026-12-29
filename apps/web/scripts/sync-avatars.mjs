import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, "..")
const repoRoot = path.resolve(webRoot, "..", "..")
const sourceDir = path.join(repoRoot, "assets", "avatars")
const targetDir = path.join(webRoot, "public", "avatars")

const REQUIRED_VRMS = ["bisindo-male.vrm", "bisindo-female.vrm"]

if (!fs.existsSync(sourceDir)) {
  console.error(
    `[sync-avatars] ERROR: Source directory not found: ${sourceDir}. Ensure assets/avatars is present (e.g. COPY assets/avatars assets/avatars in Dockerfile.web before pnpm build).`
  )
  process.exit(1)
}

const missingRequired = REQUIRED_VRMS.filter((filename) => {
  const candidate = path.join(sourceDir, filename)
  return !fs.existsSync(candidate) || fs.statSync(candidate).size <= 0
})

if (missingRequired.length > 0) {
  console.error(
    `[sync-avatars] ERROR: Missing required VRM avatar assets in ${sourceDir}: ${missingRequired.join(", ")}`
  )
  process.exit(1)
}

fs.mkdirSync(targetDir, { recursive: true })

const vrmFiles = fs
  .readdirSync(sourceDir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".vrm"))
  .map((entry) => entry.name)

let copied = 0
let skipped = 0

for (const filename of vrmFiles) {
  const srcPath = path.join(sourceDir, filename)
  const destPath = path.join(targetDir, filename)
  const srcStat = fs.statSync(srcPath)

  if (fs.existsSync(destPath)) {
    const destStat = fs.statSync(destPath)
    if (
      destStat.size === srcStat.size &&
      Math.trunc(destStat.mtimeMs) >= Math.trunc(srcStat.mtimeMs)
    ) {
      skipped += 1
      continue
    }
  }

  fs.copyFileSync(srcPath, destPath)
  copied += 1
}

console.log(
  `[sync-avatars] Ready (${vrmFiles.length} VRM: ${copied} copied, ${skipped} up-to-date).`
)
