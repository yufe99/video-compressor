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

// Audio is recorded at a fixed rate (see encode.ts); it counts toward the
// target size, so the video bitrate is what remains after it.
export const AUDIO_KBPS = 96;

// Total (video+audio) kbit/s that lands on the target: MB = kbps * s / 8000.
export function totalKbpsForTarget(targetMb: number, seconds: number): number {
  if (!(seconds > 0) || !(targetMb > 0)) return 0;
  return (targetMb * 8000) / seconds;
}

// The video bitrate for a job: the lowest of (a) what the target size
// allows, (b) the visitor's Quality slider, and (c) the source's own
// bitrate, so a generous target never inflates a small file. All kbit/s.
export function videoKbpsForJob(opts: {
  targetMb: number;
  qualityKbps: number;
  seconds: number;
  sourceBytes: number;
  hasAudio: boolean;
}): number {
  const audio = opts.hasAudio ? AUDIO_KBPS : 0;
  const caps = [totalKbpsForTarget(opts.targetMb, opts.seconds)];
  if (opts.qualityKbps > 0) caps.push(opts.qualityKbps + audio);
  if (opts.sourceBytes > 0 && opts.seconds > 0) caps.push((opts.sourceBytes * 8) / opts.seconds / 1000);
  const total = Math.min(...caps.filter((c) => c > 0));
  return Math.max(100, Math.min(20000, Math.round(total - audio)));
}

// Estimated output size in MB, from the same caps the encoder uses.
export function estimateMb(opts: {
  targetMb: number;
  bitrateKbps: number;
  seconds: number;
  sourceBytes?: number;
  hasAudio?: boolean;
}): number {
  const { targetMb, bitrateKbps, seconds } = opts;
  if (!(seconds > 0) || !(bitrateKbps > 0)) return targetMb;
  const videoKbps = videoKbpsForJob({
    targetMb,
    qualityKbps: bitrateKbps,
    seconds,
    sourceBytes: opts.sourceBytes ?? 0,
    hasAudio: opts.hasAudio ?? true,
  });
  const audio = (opts.hasAudio ?? true) ? AUDIO_KBPS : 0;
  return Math.min(targetMb, ((videoKbps + audio) * seconds) / 8000);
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
