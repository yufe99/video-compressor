// The encoding engine: the browser re-encodes the visitor's video on their
// own device. Frames are decoded by the browser's <video> element, drawn to
// a canvas at the target resolution, and recorded by MediaRecorder at the
// target bitrate. Nothing is uploaded. When WebCodecs exists on a platform
// it would take the same path with finer control; the recorder path is the
// one that runs everywhere, phones included.
//
// The engine is real-time: a clip of N seconds takes about N seconds, which
// the progress readout states honestly rather than promising away.

import { demux, DemuxError } from "./demux";
import { mimeExt, pickRecorderMime } from "./plan";

export type EncodeProgress = {
  stage: "reading" | "encoding" | "writing";
  percent: number;
  secondsLeft: number | null;
};

export type EncodeResult = {
  blob: Blob;
  mimeType: string;
  ext: string;
  width: number;
  height: number;
  seconds: number;
  audio: boolean;
};

export class EncodeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type EngineOpts = {
  file: File;
  width: number;
  height: number;
  fps: number;
  videoBitsPerSecond: number;
  wantAudio: boolean;
  watermark?: boolean;
  onProgress: (p: EncodeProgress) => void;
};

const STALL_MS = 25000;

// The container table is only read to have a duration before the element
// reports one; past this size (a camera MOV can be far larger) the whole file
// is not held in memory just for that, and the element's metadata is used.
const DEMUX_MAX_BYTES = 256 * 1024 * 1024;

// QuickTime files often reach the picker with no MIME type, or a generic one.
// A typed Blob lets the <video> element pick its demuxer instead of refusing
// the file outright.
const MIME_BY_EXT: Record<string, string> = {
  mov: "video/quicktime",
  qt: "video/quicktime",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
};

function playableSource(file: File): Blob {
  if (file.type && file.type.startsWith("video/")) return file;
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  const type = MIME_BY_EXT[ext];
  return type ? new Blob([file], { type }) : file;
}

// Free-plan watermark: small semi-transparent site name, bottom-right,
// drawn on the encode canvas so it is baked into every output frame.
// Pro plans never pass watermark:true.
export const WATERMARK_TEXT = "videocompressor.cc";
function drawWatermark(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const fontPx = Math.max(12, Math.round(height * 0.032));
  const pad = Math.round(fontPx * 0.7);
  ctx.save();
  ctx.font = `600 ${fontPx}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = Math.max(2, fontPx * 0.18);
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = "rgba(255,255,255,0.62)";
  ctx.fillText(WATERMARK_TEXT, width - pad, height - pad);
  ctx.restore();
}

export async function encodeClip(opts: EngineOpts): Promise<EncodeResult> {
  const { file, width, height, fps, videoBitsPerSecond, wantAudio, watermark, onProgress } = opts;
  if (width < 2 || height < 2) throw new EncodeError("file-corrupt", "Could not read a video size from that file.");

  // --- read the file (metadata first, so the readout is honest) ----------
  onProgress({ stage: "reading", percent: 8, secondsLeft: null });
  let durationSec = 0;
  try {
    if (file.size <= DEMUX_MAX_BYTES) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const d = demux(buf);
      durationSec = d.durationUs / 1_000_000;
    }
  } catch (err) {
    if (err instanceof DemuxError && err.code === "format-unsupported") {
      throw new EncodeError("format-unsupported", err.message);
    }
    // The container table could not be parsed; the browser's own decoder is
    // the authority for playback, so keep going and let the element report a
    // genuinely unreadable file.
  }
  onProgress({ stage: "reading", percent: 15, secondsLeft: null });

  const mime = pickRecorderMime();
  if (!mime) throw new EncodeError("encoder-unavailable", "This browser cannot record video here.");

  // --- set up the player -------------------------------------------------
  const video = document.createElement("video");
  const sourceUrl = URL.createObjectURL(playableSource(file));
  video.src = sourceUrl;
  video.muted = false;
  video.playsInline = true;
  video.preload = "auto";
  video.style.cssText = "position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;";
  document.body.appendChild(video);

  let audioCtx: AudioContext | null = null;
  let audioTrack: MediaStreamTrack | null = null;
  let recorder: MediaRecorder | null = null;
  let stalled = false;
  let lastTick = Date.now();
  const cleanup: (() => void)[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const onErr = () => reject(new EncodeError("file-corrupt", "That file looks damaged and could not be read."));
      video.onerror = onErr;
      video.onloadedmetadata = () => {
        if (Number.isFinite(video.duration) && video.duration > 0.05) {
          durationSec = video.duration;
        }
        resolve();
      };
      // Some files report no duration until first frames decode.
      video.oncanplay = () => {
        if (durationSec <= 0 && Number.isFinite(video.duration) && video.duration > 0.05) {
          durationSec = video.duration;
        }
        resolve();
      };
      setTimeout(() => {
        if (video.readyState < 1) reject(new EncodeError("file-corrupt", "That file could not be read all the way."));
      }, 20000);
    });

    if (!(durationSec > 0)) throw new EncodeError("file-corrupt", "No video track could be read from that file.");

    // --- canvas + capture stream ------------------------------------------
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new EncodeError("memory", "The browser ran out of memory for this video.");

    // Audio, when the file has an AAC track we can keep: route the element's
    // audio through Web Audio into the recorded stream.
    if (wantAudio) {
      try {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new Ctor();
        const srcNode = audioCtx.createMediaElementSource(video);
        const dest = audioCtx.createMediaStreamDestination();
        // Capture only: connecting to audioCtx.destination would play the
        // clip aloud through the visitor's speakers while it compresses.
        srcNode.connect(dest);
        audioTrack = dest.stream.getAudioTracks()[0] ?? null;
        if (audioCtx.state === "suspended") await audioCtx.resume();
        if (!audioTrack) audioCtx = null;
      } catch {
        // No audio routing available: video only, said so in the result.
        audioCtx = null;
      }
    }

    const canvasStream = canvas.captureStream(fps > 0 ? fps : 30);
    const tracks = [...canvasStream.getVideoTracks()];
    if (audioTrack) tracks.push(audioTrack);
    const stream = new MediaStream(tracks);

    recorder = new MediaRecorder(stream, {
      mimeType: mime,
      videoBitsPerSecond,
      audioBitsPerSecond: 96_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const done = new Promise<Blob>((resolve, reject) => {
      recorder!.onstop = () => resolve(new Blob(chunks, { type: mime }));
      recorder!.onerror = () => reject(new EncodeError("encoder-unavailable", "This browser cannot encode video here."));
    });

    // --- play and draw -----------------------------------------------------
    onProgress({ stage: "encoding", percent: 20, secondsLeft: durationSec });
    try {
      await video.play();
    } catch {
      // Autoplay refused (no gesture): the job cannot start; caller reports.
      throw new EncodeError("encoder-unavailable", "The browser would not start playback. Press the button again.");
    }

    recorder.start(250);
    let raf = 0;
    let lastTime = -1;
    let lastAdvance = Date.now();
    let lastProgressAt = 0;
    const drawFrame = () => {
      if (video.readyState >= 2) {
        ctx.drawImage(video, 0, 0, width, height);
        if (watermark) drawWatermark(ctx, width, height);
      }
      const t = video.currentTime;
      if (Math.abs(t - lastTime) > 0.01) {
        lastTime = t;
        lastAdvance = Date.now();
      }
      const now = Date.now();
      if (now - lastProgressAt >= 250) {
        lastProgressAt = now;
        const pct = durationSec > 0 ? 20 + Math.min(75, (t / durationSec) * 75) : 20;
        const left = durationSec > 0 ? Math.max(0, durationSec - t) : null;
        onProgress({ stage: "encoding", percent: pct, secondsLeft: left });
      }
    };
    const draw = () => {
      drawFrame();
      raf = requestAnimationFrame(draw);
    };
    draw();
    // requestAnimationFrame stops in a hidden tab while the video keeps
    // playing; a timer keeps frames flowing (at a lower rate) so leaving
    // the tab does not freeze the picture for the rest of the clip.
    const drawTimer = setInterval(drawFrame, 250);
    cleanup.push(() => {
      cancelAnimationFrame(raf);
      clearInterval(drawTimer);
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        clearTimeout(hardTimer);
        fn();
      };
      video.onended = () => settle(resolve);
      video.onerror = () =>
        settle(() => reject(new EncodeError("file-corrupt", "That file looks damaged and could not be read.")));
      // A clip that stops advancing for 10 s is stuck, whenever that
      // happens; a clip that never ends is bounded by its own length
      // plus slack.
      const watchdog = setInterval(() => {
        if (Date.now() - lastAdvance > 10000) {
          settle(() =>
            reject(new EncodeError("timeout", "The job took too long. Try a shorter clip or a lower resolution.")),
          );
        }
      }, 1000);
      const hardMs = (durationSec > 0 ? durationSec * 1000 : 30000) + 30000;
      const hardTimer = setTimeout(() => {
        settle(() =>
          reject(new EncodeError("timeout", "The job took too long. Try a shorter clip or a lower resolution.")),
        );
      }, hardMs);
    });

    cancelAnimationFrame(raf);
    clearInterval(drawTimer);
    recorder.stop();
    video.pause();
    const blob = await done;
    onProgress({ stage: "writing", percent: 99, secondsLeft: 0 });

    if (!blob.size) throw new EncodeError("encoder-unavailable", "The browser produced an empty result.");

    return {
      blob,
      mimeType: blob.type || mime,
      ext: mimeExt(mime),
      width,
      height,
      seconds: durationSec,
      audio: Boolean(audioTrack),
    };
  } finally {
    try {
      video.pause();
    } catch {
      // ignore
    }
    video.onended = null;
    video.onerror = null;
    video.remove();
    URL.revokeObjectURL(sourceUrl);
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (audioCtx) {
      try {
        await audioCtx.close();
      } catch {
        // ignore
      }
    }
    cleanup.forEach((fn) => fn());
  }
}
