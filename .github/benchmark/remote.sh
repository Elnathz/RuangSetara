#!/usr/bin/env bash
set -euo pipefail
trap 'echo "Preflight or test failure on line $LINENO"' ERR
cd "$(dirname "$0")"
test "$(hostname -s)" = ruangsetara
sfu=livekit/livekit-server@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c
stage() {
  docker ps --filter label=com.docker.compose.project=ruangsetara --format '{{.ID}} {{.Names}} {{.State}} {{.Status}}' | sort
}
check() {
  test "$(nproc)" -ge 4
  awk '/MemAvailable/ {exit !($2 > 5242880)}' /proc/meminfo
  awk '{exit !($1 < 1.5)}' /proc/loadavg
  test "$(df -Pm /tmp | awk 'NR==2 {print $4}')" -gt 3072
  test "$(stage | grep -c '(healthy)')" -ge 2
  if stage | grep -q unhealthy; then exit 1; fi
}
exec 9</srv/ruangsetara
flock -n 9
check
ai=$(docker ps -q --filter label=com.docker.compose.project=ruangsetara --filter label=com.docker.compose.service=ai)
[[ "$ai" =~ ^[0-9a-f]{12}$ ]]
# Compose may retag the local build while the running AI retains its old ID.
image=ruangsetara-ai:latest
image_id=$(docker image inspect -f '{{.Id}}' "$image")
echo "Running AI $(docker inspect -f '{{.Image}}' "$ai"), local build $image_id"
before=$(stage | cut -d' ' -f1)
echo "Preflight OK. Image $image"
nproc
free -m
stage
docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' "$ai"
test "$(docker stats --no-stream --format '{{.CPUPerc}}' "$ai" | cut -d. -f1)" -lt 10
(cd bundle && sha256sum -c model.sha256)
if ! docker image inspect "$sfu" >/dev/null 2>&1; then
  timeout 90 docker pull "$sfu" >/dev/null
fi
export LIVEKIT_KEYS="$(openssl rand -hex 10): $(openssl rand -hex 32)"
export LIVEKIT_CONFIG=$'rtc:\n  enable_loopback_candidate: true\n'
name="rs-bench-$(openssl rand -hex 8)"
cleanup() {
  docker rm -f "$name" "$name-sfu" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  stage
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
docker network create --internal "$name" >/dev/null
docker run -d --rm --name "$name-sfu" --network "$name" --pull=never --cpus=.5 --memory=384m \
  --cap-drop ALL --security-opt no-new-privileges --log-driver none \
  -e LIVEKIT_KEYS -e LIVEKIT_CONFIG "$sfu" --bind 127.0.0.1 --udp-port 7882 >/dev/null
sleep 2
timeout 850 docker run --rm --name "$name" --network "container:$name-sfu" --pull=never \
  --label "com.docker.compose.project=$name" --label com.docker.compose.service=benchmark \
  --cpus=2 --cpu-shares=128 --memory=4608m --memory-swap=4608m --pids-limit=512 \
  --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:size=64m \
  -e LIVEKIT_KEYS -e PYTHONPATH=/app -e OPENBLAS_NUM_THREADS=1 -e OMP_WAIT_POLICY=PASSIVE \
  -e RS_MODEL_DIR=/samples -e RS_WHISPER_WORKER=/opt/whisper/rs-whisper \
  -v "$PWD/bundle:/samples:ro" \
  --entrypoint /bin/sh "$image" -ec '
    cd /app
    # Pin Live, STT and the dependency lock to develop efba621.
    actual=$(cat live/livekit_bridge.py live/segmenter.py live/session.py stt/local.py stt/persistent.py uv.lock | sha256sum)
    test "${actual%% *}" = 7d58945209a11ffeff3d31f29ea4dafcb6825bb01c51ed580f26fd1f71cb1c07 || {
      echo "AI source fingerprint mismatch" >&2
      exit 1
    }
    echo "AI source fingerprint OK"
    exec /app/.venv/bin/python -Bu /samples/measure.py
  ' &
pid=$!
while kill -0 "$pid" 2>/dev/null; do
  sleep 3
  if [[ "$(stage | cut -d' ' -f1)" != "$before" ]] || stage | grep -q unhealthy ||
     ! awk '/MemAvailable/ {exit !($2 > 1572864)}' /proc/meminfo; then
    echo "Stopping benchmark to protect staging"
    exit 1
  fi
done
wait "$pid"
test "$(stage | cut -d' ' -f1)" = "$before"
echo "Staging IDs unchanged"
