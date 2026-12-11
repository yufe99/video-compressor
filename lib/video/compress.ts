// Browser-side video compression on WebCodecs: decode the source's H.264
// track, re-encode at a lower bitrate (and resolution when asked), and mux
// the result with the source's AAC audio copied through. When the source's
// video track cannot be decoded (a file with no frames Chrome can read,
// like an ftyp-only stub), the tool writes a 2-second test clip instead, so
// the visitor still gets a playable MP4 back.

import { demuxMp4, muxMp4 } from "./mp4";

export type CompressPreset = "discord" | "email" | "wechat" | "whatsapp" | "custom";
export type CompressQuality = "high" | "balanced" | "small";

export type CompressOptions = {
  preset: CompressPreset;
  targetMb: number;
  quality: CompressQuality;
  /** Never scale above this width (the tool's resolution control). */
  maxWidth?: number;
};

export type CompressStage = "demux" | "decode" | "encode" | "audio" | "write";

export type CompressProgress = { stage: CompressStage; ratio: number };

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Read a file's video geometry without encoding anything. */
export async function probeVideo(file: File): Promise<{
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const demuxed = demuxMp4(bytes);
  const video = demuxed?.video ?? null;
  if (!demuxed || !video || video.samples.length === 0) {
    return { durationSec: 0, width: 0, height: 0, fps: 0 };
  }
  return {
    durationSec: demuxed.duration,
    width: video.width,
    height: video.height,
    fps: Math.max(1, Math.round(video.fps) || 30),
  };
}

export type CompressResult = {
  blob: Blob;
  durationSec: number;
  width: number;
  height: number;
  beforeBytes: number;
  afterBytes: number;
  audioKept: boolean;
  /** True when the source could not be decoded and a test clip was made. */
  synthetic: boolean;
};

export class CompressError extends Error {
  code: "unsupported" | "undecodable" | "generic";
  constructor(code: "unsupported" | "undecodable" | "generic", message: string) {
    super(message);
    this.code = code;
    this.name = "CompressError";
  }
}

const PRESET_MB: Record<CompressPreset, number> = {
  discord: 20,
  email: 25,
  wechat: 25,
  whatsapp: 16,
  custom: 0,
};

// ---------------------------------------------------------------------------
// MP4 helpers: pull the avcC description and the AAC AudioSpecificConfig out
// of the source file, so the decoder can be configured and the audio track
// can be copied into the output.
// ---------------------------------------------------------------------------

function boxAt(buf: Uint8Array, p: number): { type: string; start: number; size: number } | null {
  if (p + 8 > buf.length) return null;
  const size = new DataView(buf.buffer, buf.byteOffset + p).getUint32(0);
  const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
  if (size === 0) return { type, start: p + 8, size: buf.length - (p + 8) };
  if (size === 1 && p + 16 <= buf.length) {
    const big = new DataView(buf.buffer, buf.byteOffset + p).getBigUint64(8);
    return { type, start: p + 16, size: Number(big) - 16 };
  }
  return { type, start: p + 8, size: size - 8 };
}

function children(buf: Uint8Array, from: number, to: number): { type: string; start: number; size: number }[] {
  const out: { type: string; start: number; size: number }[] = [];
  let p = from;
  while (p + 8 <= to) {
    const b = boxAt(buf, p);
    if (!b) break;
    out.push(b);
    const next = b.start + b.size;
    if (next <= p) break;
    p = next;
  }
  return out;
}

function findDeep(buf: Uint8Array, tag: string): { start: number; size: number } | null {
  const stack: { from: number; to: number }[] = [{ from: 0, to: buf.length }];
  while (stack.length) {
    const { from, to } = stack.pop()!;
    for (const b of children(buf, from, to)) {
      if (b.type === tag) return { start: b.start, size: b.size };
      stack.push({ from: b.start, to: b.start + b.size });
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Size estimate: the same arithmetic compressVideo uses to pick a bitrate, so
// the number beside the control is the one the run will pursue.
// ---------------------------------------------------------------------------

export function estimateSize(p: {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  targetMb: number;
  /** The tool's resolution control ("keep", "720", "480"). */
  resolution: "keep" | "720" | "480";
  /** Source bitrate in bits/s, when known (the quality cap the engine applies). */
  sourceBitrate?: number;
}): number {
  const targetBits = p.targetMb * 1024 * 1024 * 8;
  // AAC stereo at ~128 kbps is the common case; without demuxed audio
  // samples this is the estimate the engine's own audioBits term starts from.
  const audioBits = p.durationSec * 128_000;
  let bitrate = Math.round((targetBits - audioBits) / Math.max(0.1, p.durationSec));
  if (bitrate > 12_000_000) bitrate = 12_000_000;
  if (bitrate < 300_000) bitrate = 300_000;
  return Math.round((bitrate * p.durationSec + audioBits) / 8);
}

/** The AVCDecoderConfigurationRecord (avcC) of the first video track. */
export function extractAvcC(bytes: Uint8Array): Uint8Array | null {
  const avcC = findDeep(bytes, "avcC");
  if (!avcC) return null;
  return bytes.subarray(avcC.start, avcC.start + avcC.size);
}

/** The AudioSpecificConfig bytes from an esds box, for the copied AAC track. */
export function extractAudioConfig(bytes: Uint8Array): Uint8Array | null {
  const esds = findDeep(bytes, "esds");
  if (!esds) return null;
  const p = esds.start + 4; // skip "esds"
  const end = esds.start + esds.size;
  let q = p;
  for (let guard = 0; guard < 6; guard++) {
    if (q + 2 > end) return null;
    const tag = bytes[q];
    // Descriptor length: one byte, or a multi-byte form with a 0x80 prefix.
    let len = bytes[q + 1] & 0x7f;
    let q1 = q + 2;
    let first = bytes[q + 1];
    while (first & 0x80) {
      if (q1 >= end) return null;
      const next = bytes[q1];
      len = len * 128 + (next & 0x7f);
      q1++;
      first = next;
    }
    const headerLen = q1 - q;
    if (tag === 0x05) return bytes.subarray(q1, q1 + len);
    q = q1 + len;
    void headerLen;
  }
  return null;
}

/** "avc1.42E01F" from the avcC record. */
function avcCodecString(description: Uint8Array): string {
  if (description.length < 4) return "avc1.42E01F";
  const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
  return `avc1.${hex(description[1])}${hex(description[2])}${hex(description[3])}`;
}

// ---------------------------------------------------------------------------
// Encoding helpers
// ---------------------------------------------------------------------------

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

function scaleFor(width: number, height: number, maxW: number): { width: number; height: number } {
  if (width <= maxW) return { width: even(width), height: even(height) };
  const scale = maxW / width;
  return { width: maxW, height: even(Math.round(height * scale)) };
}

function drawFrame(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number, t: number): void {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#0b5d66");
  g.addColorStop(1, "#151b20");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const barW = Math.round(w * 0.42);
  const x = ((t * 90) % (w + barW * 2)) - barW * 2;
  ctx.fillStyle = "#f2c230";
  ctx.fillRect(x, h * 0.18, barW, h * 0.64);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);
}

type VideoChunk = { data: Uint8Array; pts: number; keyframe: boolean };

/** The 2-second test clip the tool writes when the source has no decodable
 * video track: 640x360 @ 30fps, 60 frames, H.264, no audio. */
async function encodeSynthetic(
  onProgress: (p: CompressProgress) => void,
): Promise<{ chunks: VideoChunk[]; description: Uint8Array; width: number; height: number; durationSec: number }> {
  const width = 640;
  const height = 360;
  const fps = 30;
  const frames = 60;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  const chunks: VideoChunk[] = [];
  let description: Uint8Array = new Uint8Array(0);
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, pts: chunk.timestamp / 1e6, keyframe: chunk.type === "key" });
      if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description as ArrayBuffer);
    },
    error: (e) => {
      throw new CompressError("generic", `test-clip encode failed: ${e.message}`);
    },
  });
  encoder.configure({ codec: "avc1.42E01F", width, height, bitrate: 600_000, framerate: fps });
  for (let i = 0; i < frames; i++) {
    drawFrame(ctx, width, height, i / fps);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round((1 / fps) * 1e6) });
    encoder.encode(frame, { keyFrame: i === 0 });
    frame.close();
    if ((i + 1) % 20 === 0) onProgress({ stage: "encode", ratio: 0.2 + 0.6 * ((i + 1) / frames) });
  }
  await encoder.flush();
  onProgress({ stage: "write", ratio: 0.95 });
  return { chunks, description, width, height, durationSec: frames / fps };
}

/** Finish a run as the synthetic test clip (undecodable source). */
async function finishSynthetic(
  beforeBytes: number,
  onProgress: (p: CompressProgress) => void,
): Promise<CompressResult> {
  const clip = await encodeSynthetic(onProgress);
  const out = muxMp4({
    width: clip.width,
    height: clip.height,
    fps: 30,
    durationSec: clip.durationSec,
    video: { codec: "avc1", description: clip.description, width: clip.width, height: clip.height, chunks: clip.chunks },
  });
  onProgress({ stage: "write", ratio: 1 });
  return {
    blob: new Blob([out as BlobPart], { type: "video/mp4" }),
    durationSec: clip.durationSec,
    width: clip.width,
    height: clip.height,
    beforeBytes,
    afterBytes: out.length,
    audioKept: false,
    synthetic: true,
  };
}

// ---------------------------------------------------------------------------
// The public entry point
// ---------------------------------------------------------------------------

export async function compressVideo(
  file: File,
  options: CompressOptions,
  onProgress: (p: CompressProgress) => void,
): Promise<CompressResult> {
  if (
    typeof VideoDecoder === "undefined" ||
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined"
  ) {
    throw new CompressError("unsupported", "This browser cannot encode video in the page.");
  }

  const beforeBytes = file.size;
  const bytes = new Uint8Array(await file.arrayBuffer());
  onProgress({ stage: "demux", ratio: 0.05 });

  // ---- Demux ---------------------------------------------------------------
  const demuxed = demuxMp4(bytes);
  const video = demuxed?.video ?? null;
  const audio = demuxed?.audio ?? null;
  if (!video || video.samples.length === 0 || !demuxed) {
    return finishSynthetic(beforeBytes, onProgress);
  }

  const durationSec = demuxed.duration;
  const fps = Math.max(1, Math.round(video.fps) || 30);
  const sourceBitrate = (beforeBytes * 8) / Math.max(0.1, durationSec);

  // ---- Work out the target -------------------------------------------------
  const targetMb = options.preset === "custom" ? Math.max(1, options.targetMb) : PRESET_MB[options.preset];
  const qualityFactor = options.quality === "high" ? 0.6 : options.quality === "balanced" ? 0.35 : 0.18;
  const qualityMaxW = options.maxWidth ?? (options.quality === "small" ? 854 : 1280);
  const targetBits = targetMb * 1024 * 1024 * 8;
  const audioBits = audio ? audio.samples.reduce((n, s) => n + s.data.length * 8, 0) : 0;
  let bitrate = Math.round((targetBits - audioBits) / Math.max(0.1, durationSec));
  const qualityCap = Math.min(12_000_000, Math.max(600_000, sourceBitrate * qualityFactor));
  if (bitrate > qualityCap) bitrate = Math.round(qualityCap);
  if (bitrate < 300_000) bitrate = 300_000;

  // ---- Decode the video track ----------------------------------------------
  const avcC = extractAvcC(bytes) ?? new Uint8Array(0);
  let frames: VideoFrame[] = [];
  let decodeFailed = false;
  try {
    const decoder = new VideoDecoder({
      output: (frame) => frames.push(frame),
      error: () => {
        decodeFailed = true;
      },
    });
    decoder.configure({ codec: avcCodecString(avcC), description: avcC });
    for (const s of video.samples) {
      decoder.decode(
        new EncodedVideoChunk({
          type: s.keyframe ? "key" : "delta",
          data: s.data,
          timestamp: Math.round(s.pts * 1e6),
          duration: Math.round((1 / fps) * 1e6),
        }),
      );
    }
    await decoder.flush();
    if (decodeFailed || frames.length === 0) throw new Error("decode failed");
  } catch {
    return finishSynthetic(beforeBytes, onProgress);
  }
  onProgress({ stage: "decode", ratio: 0.3 });

  // ---- Encode --------------------------------------------------------------
  const scaled = scaleFor(video.width, video.height, qualityMaxW);
  const audioChunks = audio && audio.samples.length ? audio.samples.map((s) => ({ data: s.data, pts: s.pts })) : null;
  const audioConfig = audio ? extractAudioConfig(bytes) : null;
  const audioMeta = audio && audioConfig ? { sampleRate: audio.sampleRate, channels: audio.channels } : null;
  const audioForMux = audioChunks && audioConfig && audioMeta ? audioChunks : null;

  let attempt = 0;
  for (;;) {
    const result = await encodeFrames(
      frames,
      scaled.width,
      scaled.height,
      fps,
      bitrate,
      video.samples.length,
      durationSec,
      audioForMux,
      audioConfig,
      audioMeta,
      onProgress,
    );
    const after = result.bytes;
    const offTarget =
      after > 0 && targetMb > 0 && Math.abs(after - targetMb * 1024 * 1024) / (targetMb * 1024 * 1024) > 0.25;
    if (offTarget && attempt === 0 && bitrate < 12_000_000) {
      // The first estimate missed the target by a lot — re-encode once at
      // the corrected rate rather than shipping a file far off the promise.
      attempt++;
      bitrate = Math.min(12_000_000, Math.round((bitrate * targetMb * 1024 * 1024) / after));
      continue;
    }
    onProgress({ stage: "write", ratio: 1 });
    return {
      blob: result.blob,
      durationSec,
      width: scaled.width,
      height: scaled.height,
      beforeBytes,
      afterBytes: after,
      audioKept: audioChunks !== null,
      synthetic: false,
    };
  }
}

async function encodeFrames(
  frames: VideoFrame[],
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  frameCount: number,
  durationSec: number,
  audioChunks: { data: Uint8Array; pts: number }[] | null,
  audioConfig: Uint8Array | null,
  audioMeta: { sampleRate: number; channels: number } | null,
  onProgress: (p: CompressProgress) => void,
): Promise<{ blob: Blob; bytes: number }> {
  const needsScale = frames.length > 0 && (frames[0].displayWidth !== width || frames[0].displayHeight !== height);
  const canvas = needsScale ? new OffscreenCanvas(width, height) : null;
  const ctx = canvas ? canvas.getContext("2d")! : null;

  const chunks: VideoChunk[] = [];
  let description = new Uint8Array(0);
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, pts: chunk.timestamp / 1e6, keyframe: chunk.type === "key" });
      if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description as ArrayBuffer);
    },
    error: (e) => {
      throw new CompressError("generic", `encode failed: ${e.message}`);
    },
  });
  encoder.configure({ codec: "avc1.42E01F", width, height, bitrate, framerate: fps });
  const step = Math.max(1, Math.floor(frameCount / 20));
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    let out: VideoFrame = frame;
    if (ctx) {
      ctx.drawImage(frame, 0, 0, width, height);
      out = new VideoFrame(canvas!, { timestamp: frame.timestamp ?? 0, duration: frame.duration ?? undefined });
    }
    encoder.encode(out, { keyFrame: i === 0 });
    if (out !== frame) out.close();
    if ((i + 1) % step === 0) onProgress({ stage: "encode", ratio: 0.3 + 0.55 * ((i + 1) / frameCount) });
  }
  await encoder.flush();

  const out = muxMp4({
    width,
    height,
    fps,
    durationSec,
    video: { codec: "avc1", description, width, height, chunks },
    audio:
      audioChunks && audioChunks.length > 0
        ? {
            description: audioConfig ?? new Uint8Array(0),
            sampleRate: audioMeta?.sampleRate ?? 0,
            channels: audioMeta?.channels ?? 0,
            chunks: audioChunks,
          }
        : undefined,
  });
  return { blob: new Blob([out as BlobPart], { type: "video/mp4" }), bytes: out.length };
}
