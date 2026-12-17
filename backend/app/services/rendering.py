"""Deterministic frame capture with headless Chromium, streamed into FFmpeg (no frames kept on disk).

Several browser pages render different frame batches in parallel (GPU-accelerated canvas when available);
batches are written to FFmpeg strictly in order, so output is identical to single-page rendering."""
import asyncio
import base64
import math
import subprocess
from pathlib import Path

from .. import config
from .media import NO_WINDOW, MediaError, video_encoder

GPU_ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-gpu-rasterization"]
# Default: pure CPU drawing. Chromium never opens the graphics drivers (avoids GPU power-state driver crashes).
CPU_ARGS = ["--disable-gpu", "--disable-gpu-compositing", "--disable-software-rasterizer"]
# 3D engine: WebGL via SwiftShader (runs on the CPU, hardware GPU stays disabled)
CPU_WEBGL_ARGS = ["--disable-gpu", "--disable-gpu-compositing", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


class Cancelled(Exception):
    pass


def render_video(pid: str, audio_path: Path, duration: float, out_path: Path, width: int, height: int,
                 on_progress, cancel_event) -> dict:
    fps = config.RENDER_FPS
    total = math.ceil(duration * fps)
    tmp_out = config.TEMP_DIR / f"{pid}-render.mp4"
    encoder = video_encoder()
    venc = (["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-tune", "animation"]
            if encoder == "libx264" else ["-c:v", "mpeg4", "-q:v", "3"])
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
           "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(fps), "-i", "-",
           "-i", str(audio_path), "-map", "0:v:0", "-map", "1:a:0",
           *venc, "-threads", str(config.ENCODE_THREADS), "-pix_fmt", "yuv420p", "-r", str(fps),
           "-c:a", "aac", "-b:a", "192k", "-t", f"{duration:.3f}", "-movflags", "+faststart", str(tmp_out)]

    on_progress(0.0, "Starting renderer")
    ff = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW)
    try:
        asyncio.run(_capture(pid, width, height, fps, total, ff, on_progress, cancel_event))
        ff.stdin.close()
        on_progress(1.0, "Finalizing MP4")
        if ff.wait(timeout=600) != 0:
            raise MediaError("FFmpeg encoding failed: " + ff.stderr.read().decode(errors="ignore")[-400:])
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_out.replace(out_path)
        return {"width": width, "height": height, "fps": fps, "frames": total, "encoder": encoder}
    except (BrokenPipeError, OSError) as e:
        if isinstance(e, MediaError):
            raise
        raise MediaError("FFmpeg stopped unexpectedly: " + (ff.stderr.read().decode(errors="ignore")[-400:] or str(e)))
    finally:
        if ff.poll() is None:
            ff.kill()
        ff.wait()
        tmp_out.unlink(missing_ok=True)


async def _capture(pid, width, height, fps, total, ff, on_progress, cancel_event):
    from playwright.async_api import async_playwright

    batch = config.RENDER_BATCH
    batches = [(f, min(batch, total - f)) for f in range(0, total, batch)]
    workers = max(1, min(config.RENDER_WORKERS, len(batches)))
    results: dict = {}
    next_job = 0
    written = 0
    ready = asyncio.Condition()

    async with async_playwright() as p:
        try:
            browser = await p.chromium.launch(args=GPU_ARGS if config.RENDER_GPU else CPU_WEBGL_ARGS if config.RENDER_ENGINE == "3d" else CPU_ARGS)
        except Exception as e:
            raise MediaError("Chromium for Playwright is not installed. Run: "
                             "backend\\.venv\\Scripts\\python -m playwright install chromium") from e
        try:
            url = f"http://{config.HOST}:{config.PORT}/render/{pid}?w={width}&h={height}&engine={config.RENDER_ENGINE}"

            async def worker():
                nonlocal next_job
                page = await browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
                await page.goto(url)
                await page.wait_for_function("window.__ready === true || window.__error", timeout=60000)
                err = await page.evaluate("window.__error || null")
                if err:
                    raise MediaError(f"Render page failed: {err}")
                while next_job < len(batches) and not cancel_event.is_set():
                    i = next_job
                    next_job += 1
                    # Back-pressure: don't run far ahead of the writer (bounds memory use)
                    async with ready:
                        await ready.wait_for(lambda: i - written_batches() < workers * 3 or cancel_event.is_set())
                    f, n = batches[i]
                    shots = await page.evaluate("([f, n, fps]) => window.__renderFrames(f, n, fps)", [f, n, fps])
                    async with ready:
                        results[i] = shots
                        ready.notify_all()
                await page.close()

            written_idx = [0]

            def written_batches():
                return written_idx[0]

            async def writer():
                nonlocal written
                loop = asyncio.get_running_loop()
                while written_idx[0] < len(batches):
                    if cancel_event.is_set():
                        raise Cancelled()
                    async with ready:
                        await ready.wait_for(lambda: written_idx[0] in results or cancel_event.is_set())
                        shots = results.pop(written_idx[0], None)
                    if shots is None:
                        continue
                    data = b"".join(base64.b64decode(s.split(",", 1)[1]) for s in shots)
                    await loop.run_in_executor(None, ff.stdin.write, data)
                    written += len(shots)
                    async with ready:
                        written_idx[0] += 1
                        ready.notify_all()
                    if written_idx[0] % 10 == 0:
                        on_progress(written / total, f"Rendering frame {written} / {total}")

            async def cancel_watch():
                while not cancel_event.is_set():
                    await asyncio.sleep(0.25)
                async with ready:
                    ready.notify_all()

            watch = asyncio.create_task(cancel_watch())
            try:
                await asyncio.gather(writer(), *[worker() for _ in range(workers)])
            finally:
                watch.cancel()
            if cancel_event.is_set():
                raise Cancelled()
        finally:
            await browser.close()
