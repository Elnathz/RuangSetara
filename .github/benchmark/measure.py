"""Ephemeral LiveKit room on loopback. Never log audio, captions or credentials."""
import asyncio
import base64
import hmac
import json
import logging
import os
import statistics
import time
from pathlib import Path
from uuid import uuid4

import av
from livekit import rtc
from live.session import bot_session
from stt import local
from persistent import PersistentWhisper
from sweep import choose, errors, grid
from stt.local import SpeechWorker

logging.disable(logging.WARNING)
key, secret = os.environ.pop("LIVEKIT_KEYS").split(": ")
uid = uuid4()
bot = f"rs-bot-{uid}"
people = [uuid4() for _ in range(10)]
url = "ws://127.0.0.1:7880"
clock = time.monotonic


def token(who):
    def enc(x):
        return base64.urlsafe_b64encode(x).rstrip(b"=")

    video = dict(room=f"rs-room-{uid}-e1", roomJoin=True, canPublish=who != bot,
                 canSubscribe=True, canPublishData=True)
    data = dict(iss=key, sub=who, exp=int(time.time()) + 300, video=video)
    body = b".".join(enc(json.dumps(x).encode()) for x in [dict(alg="HS256", typ="JWT"), data])
    return (body + b"." + enc(hmac.digest(secret.encode(), body, "sha256"))).decode()


def read(name):
    with av.open("/samples/" + name) as src:
        r = av.AudioResampler(format="s16", layout="mono", rate=16000)
        pcm = b"".join(p.to_ndarray().tobytes() for f in [*src.decode(audio=0), None]
                       for p in r.resample(f))
        assert 0 < len(pcm) <= 160000
        return pcm.ljust((len(pcm) + 639) // 640 * 640, b"\0")


async def send(src, pcm):
    for j in range(0, len(pcm), 640):
        await src.capture_frame(rtc.AudioFrame(pcm[j:j+640], 16000, 1, 320))
    await src.wait_for_playout()


def cpu():
    return int(Path("/sys/fs/cgroup/cpu.stat").read_text().split()[1])


truth = ("Komputer digunakan untuk mengolah data.", "Monitor menampilkan gambar dan tulisan.")


def configure(model, config):
    threads, beam, ctx = config
    os.environ.update(THREADS=str(threads), BEAM=str(beam), CTX=str(ctx),
                      LD_LIBRARY_PATH="/samples:/opt/whisper", RS_WHISPER_WORKER="/samples/rs02")
    # The disposable process only. Production continues using its packaged RS01.
    weights = Path(f"/samples/ggml-{model}-id-q8_0.bin")
    local.PersistentWhisper = lambda executable, _: PersistentWhisper(executable, weights)


async def main():
    samples = [read("a.wav"), read("b.wav")]
    async with SpeechWorker().live_session() as transcribe:
        baseline = [await transcribe(s) for s in samples]
        assert all(baseline)
        print(json.dumps(dict(rs01_errors=sum(map(errors, truth, baseline)),
                              pcm_ms=[len(s)//32 for s in samples])))
    for model in ("base", "small"):
        rows = []
        for config in grid():
            configure(model, config)
            async with SpeechWorker().live_session() as transcribe:
                await transcribe(samples[0])
                times, texts = [], []
                for pcm in samples:
                    start = clock()
                    texts.append(await transcribe(pcm))
                    times.append(round(1000 * (clock() - start)))
                if not all(texts) or len(set(texts)) != 2:
                    print(json.dumps(dict(rejected=model, config=config)))
                    continue
                score = sum(map(errors, truth, texts))
                rows.append((score, statistics.median(times), config))
                print(json.dumps(dict(sweep=model, config=config, ms=times, errors=score)))
        winner = choose(rows)
        configure(model, winner)
        await live(model, winner)
        await asyncio.sleep(2)


async def live(model, winner):
    global uid, bot
    uid = uuid4()
    bot = f"rs-bot-{uid}"
    samples = [read("a.wav"), read("b.wav")]
    worker = SpeechWorker()
    async with worker.live_session() as transcribe:
        refs = [await transcribe(pcm) for pcm in samples]
        assert all(refs) and len(set(refs)) == 2, "Two distinct speech controls required"
        times = []
        for i in range(10):
            start = clock()
            text = await transcribe(samples[i % 2])
            times.append(round(1000 * (clock() - start)))
            assert text == refs[i % 2], "Unstable Whisper control"
    print(json.dumps(dict(model=model, config=winner, whisper_ms=times, median_ms=statistics.median(times))), flush=True)
    rooms, sources, tracks = [], [], []
    logs = [[] for _ in people]
    statuses = []

    def listener(index):
        def receive(p):
            if p.participant and p.participant.identity == bot:
                event = json.loads(p.data)
                if event["topic"] == "rs.caption.final":
                    logs[index].append((clock(), event["data"]))
                elif index == 0 and event["topic"] == "rs.status":
                    statuses.append(event["data"])
        return receive

    try:
        for index, person in enumerate(people):
            room = rtc.Room()
            rooms.append(room)
            room.on("data_received", listener(index))
            await room.connect(url, token(str(person)), options=rtc.RoomOptions(auto_subscribe=False))
            src = rtc.AudioSource(16000, 1, queue_size_ms=100)
            sources.append(src)
            track = rtc.LocalAudioTrack.create_audio_track("mic", src)
            tracks.append(track)
            await room.local_participant.publish_track(
                track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE))
        async with bot_session(url=url, token=token(bot), room_id=uid, room_epoch=1,
                               participants=people, context_id="general", worker=worker,
                               rules=(), manifest={}, variant="local",
                               rig_version="rs-humanoid-v1", library_version="pilot") as session:
            for _ in range(100):
                if all(len(r.remote_participants) == 10 for r in rooms):
                    break
                await asyncio.sleep(.05)
            assert all(len(r.remote_participants) == 10 for r in rooms)
            child = worker._session._child
            first, last, matches, segments = [], [], 0, []
            word_errors = 0
            start_cpu, start_wall = cpu(), clock()
            for j in range(11):
                i = j % 10
                assert not session.set_floor(uid, 2, people[i])
                assert session.set_floor(uid, 1, people[i])
                for _ in range(40):
                    await send(sources[i], bytes(3200))
                    if session.bridge.audio_ready:
                        break
                assert session.bridge.audio_ready, "Microphone not ready"
                pcm = samples[i % 2]
                others = [k for k in range(10) if k != i] if j in (3, 9) else [(i+1) % 10]
                end = clock() + len(pcm) / 32000
                await asyncio.gather(send(sources[i], pcm + bytes(32000)),
                                     *(send(sources[k], samples[1-i % 2]) for k in others))
                for _ in range(200):
                    if min(map(len, logs)) > j and len(statuses) > j:
                        break
                    await asyncio.sleep(.05)
                assert all(len(log) == j+1 for log in logs), (j, list(map(len, logs)))
                caption = logs[0][j][1]
                segment = caption["segment_id"]
                assert segment not in segments
                segments.append(segment)
                assert all(log[j][1] == caption for log in logs)
                assert caption["speaker_id"] == str(people[i])
                assert statuses[j]["segment_id"] == segment and statuses[j]["reason"] == "no_supported_sign"
                word_errors += errors(truth[i % 2], caption["text_id"])
                matches += int(caption["text_id"].strip(" .").casefold() == refs[i % 2].strip(" .").casefold())
                first.append(round(1000 * (logs[0][j][0] - end)))
                last.append(round(1000 * (max(log[j][0] for log in logs) - end)))
                print(json.dumps(dict(turn=j+1, receiver_ms=first[-1], slowest_ms=last[-1])), flush=True)
            cpu_pct = round((cpu()-start_cpu)/10000/(clock()-start_wall), 1)
            assert not session.set_floor(uid, 1, None)
            await send(sources[0], samples[0] + bytes(48000))
            await asyncio.sleep(1)
            assert all(len(log) == 11 for log in logs) and not session.bridge.audio_ready
            assert worker._session._child is child and child.returncode is None
        print(json.dumps(dict(model=model, config=winner, errors=word_errors, words=55, clients=10, deliveries=sum(map(len, logs)), speaker_ok=11,
                              control_matches=matches, median_ms=statistics.median(first),
                              slowest_median_ms=statistics.median(last), max_ms=max(last),
                              below_1500=sum(t < 1500 for t in first), cpu_pct=cpu_pct,
                              peak_mib=int(Path("/sys/fs/cgroup/memory.peak").read_text()) // 1048576,
                              revoked_silent=True)), flush=True)
    finally:
        await asyncio.gather(*(r.disconnect() for r in rooms))
        for src in sources:
            await src.aclose()


asyncio.run(asyncio.wait_for(main(), 820))
