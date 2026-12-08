// Planning helpers for the compression bench: resolution scaling, the
// target-size estimate, and the plan limits the site promises.

export type ResolutionChoice = "original" | "720" | "480" | "360";

export const RES_HEIGHT: Record<ResolutionChoice, number | null> = {
  original: null,
  "720": 720,
  "480": 480,
  "360": 360,
};

export type PlanLimits = {
  maxPixels: number;
  maxSeconds: number;
  maxJobs: number; // 0 = unlimited
  batch: number;
};

// Free tier, stated on the site: 20 compressions a month, up to 1080p,
// up to 5 minutes, one at a time.
export const FREE_LIMITS: PlanLimits = {
  maxPixels: 1920 * 1080,
  maxSeconds: 300,
  maxJobs: 20,
  batch: 1,
};

// Pro tier: no monthly count, up to 4K, up to 15 minutes, 5 at a time.
export const PRO_LIMITS: PlanLimits = {
  maxPixels: 3840 * 2160,
  maxSeconds: 900,
  maxJobs: 0,
  batch: 5,
};

export function limitsFor(plan: "free" | "pro"): PlanLimits {
  return plan === "pro" ? PRO_LIMITS : FREE_LIMITS;
}

// Scale to the chosen height keeping the source aspect, both sides even.
export function scaleDims(
  srcW: number,
  srcH: number,
  choice: ResolutionChoice,
): { width: number; height: number } {
  if (choice === "original" || !srcW || !srcH) return { width: srcW, height: srcH };
  const height = RES_HEIGHT[choice]!;
  const aspect = srcW / srcH;
  let width = Math.round(height * aspect);
  width -= width % 2;
  if (width < 2) width = 2;
  return { width, height };
}

// Pixel-area factor against 1080p, clamped: the encoder bitrate scales with
// the resolution, so the estimate scales with it too.
export function resolutionFactor(width: number, height: number): number {
  const f = (width * height) / (1920 * 1080);
  return Math.min(4, Math.max(0.05, f));
}

// Estimated output size in MB: min(target, bitrate × seconds / 8 × factor).
// bitrate is kbit/s, so kbit/s × s / 8 = kB; /1000 → MB.
export function estimateMb(opts: {
  targetMb: number;
  bitrateKbps: number;
  seconds: number;
  width: number;
  height: number;
}): number {
  const { targetMb, bitrateKbps, seconds, width, height } = opts;
  if (!(seconds > 0) || !(bitrateKbps > 0)) return targetMb;
  const raw = (bitrateKbps * seconds) / 8000 * resolutionFactor(width, height);
  return Math.min(targetMb, raw);
}

// The encoder's bitrate for a target: pick the highest ladder rung whose
// estimate still fits under the target, so the output aims at the target.
const LADDER_MAX = 20000;
export function bitrateForTarget(opts: {
  targetMb: number;
  seconds: number;
  width: number;
  height: number;
}): number {
  const { targetMb, seconds } = opts;
  if (!(seconds > 0)) return 800;
  // bitrate (kbps) that lands exactly on target: target MB = b × s / 8000 × f
  const factor = resolutionFactor(opts.width, opts.height);
  const exact = (targetMb * 8000) / (seconds * Math.max(0.05, factor));
  return Math.max(100, Math.min(LADDER_MAX, Math.round(exact / 50) * 50));
}

export const TARGET_MIN_MB = 0.1;
export const TARGET_MAX_MB = 10000;

export function validateTarget(mb: number): string | null {
  if (!Number.isFinite(mb) || mb < TARGET_MIN_MB) return "min";
  if (mb > TARGET_MAX_MB) return "max";
  return null;
}

// Pick the recorder output type: MP4 (H.264) first, WebM as the honest
// fallback when a browser cannot record MP4.
export function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/mp4",
    "video/mp4;codecs=avc1.42E01E",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      // isTypeSupported can throw on odd mime strings; skip.
    }
  }
  return null;
}

export function mimeExt(mime: string): string {
  return mime.startsWith("video/mp4") ? "mp4" : "webm";
}

const UNITS = ["B", "KB", "MB", "GB"] as const;
export function formatBytes(bytes: number): string {
  let v = Math.max(0, bytes);
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u++;
  }
  const digits = v >= 100 || u === 0 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toFixed(digits)} ${UNITS[u]}`;
}

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "—";
  if (sec < 60) return `${Math.round(sec)} s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}

export function formatDuration(us: number): string {
  const sec = us / 1_000_000;
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec - m * 60);
  return m ? `${m}:${String(s).padStart(2, "0")}` : `${s} s`;
}

// Monthly usage key: real numbers once jobs have run, "—" before that.
export function runsKey(now: Date = new Date()): string {
  return `vc_runs_${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}
