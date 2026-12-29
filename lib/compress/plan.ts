// Planning helpers for the compression bench: resolution scaling, the
// target-size estimate, and the plan limits the site promises.

export type ResolutionChoice = "original" | "720" | "480" | "360";

export const RES_HEIGHT: Record<ResolutionChoice, number | null> = {
  original: null,
  "720": 720,
  "480": 480,
  "360": 360,
};

export type Tier = "free" | "monthly" | "yearly";

export type PlanLimits = {
  maxPixels: number; // source ceiling (paid tiers)
  maxOutputHeight: number; // output ceiling; free exports cap at 720p
  maxSeconds: number;
  maxJobs: number; // 0 = unlimited
  batch: number;
  watermark: boolean;
  exactTarget: boolean;
};

// Free tier, stated on the site: 5 compressions a month, output up to
// 720p, clips up to 5 minutes, one at a time, preset target sizes only,
// small watermark on the output.
export const FREE_LIMITS: PlanLimits = {
  maxPixels: 3840 * 2160,
  maxOutputHeight: 720,
  maxSeconds: 300,
  maxJobs: 5,
  batch: 1,
  watermark: true,
  exactTarget: false,
};

// Pro, billed monthly ($9 a month): 200 compressions a month, up to 4K,
// 15 minutes, batch of 5, exact custom target size, no watermark.
export const MONTHLY_LIMITS: PlanLimits = {
  maxPixels: 3840 * 2160,
  maxOutputHeight: 2160,
  maxSeconds: 900,
  maxJobs: 200,
  batch: 5,
  watermark: false,
  exactTarget: true,
};

// Pro, billed yearly ($90 a year): unlimited compressions, up to 4K, 30
// minutes, batch of 10, exact custom target size, no watermark.
export const YEARLY_LIMITS: PlanLimits = {
  maxPixels: 3840 * 2160,
  maxOutputHeight: 2160,
  maxSeconds: 1800,
  maxJobs: 0,
  batch: 10,
  watermark: false,
  exactTarget: true,
};

// Back-compat alias: a bare "pro" with no billing period reads as monthly
// (the smaller allowance), never yearly.
export const PRO_LIMITS: PlanLimits = MONTHLY_LIMITS;

export function limitsFor(plan: Tier | "pro"): PlanLimits {
  if (plan === "yearly") return YEARLY_LIMITS;
  if (plan === "monthly" || plan === "pro") return MONTHLY_LIMITS;
  return FREE_LIMITS;
}

// Cap output dimensions at the tier's height ceiling, keeping aspect.
export function capOutputDims(
  dims: { width: number; height: number },
  maxHeight: number,
): { width: number; height: number } {
  if (!dims.width || !dims.height || dims.height <= maxHeight) return dims;
  let width = Math.round((dims.width * maxHeight) / dims.height);
  width -= width % 2;
  return { width: Math.max(2, width), height: maxHeight };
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

// The 5 MB preset targets 4.5 MB: half a megabyte of headroom covers
// container overhead and the gap between 5 MiB (5,242,880 bytes) and
// 5,000,000 bytes.
export const PRESET_TARGET_5MB_MB = 4.5;

// The 25 MB preset used on the size-targeted tool pages lands just under the
// cap: a 24 MB target leaves room for container overhead on a 25 MB limit.
export const PRESET_TARGET_25MB_MB = 24;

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
    // More MP4 spellings, so a browser that records H.264 MP4 only under a
    // specific codec string still exports MP4 instead of falling back to
    // WebM; a MOV source has to come out as MP4 through the same recorder.
    "video/mp4;codecs=avc1.640028,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1",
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
