"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EncodeError } from "@/lib/compress/encode";
import { capabilityRunners } from "@/lib/capabilities";
import {
  FREE_LIMITS,
  PRO_LIMITS,
  estimateMb,
  formatBytes,
  formatDuration,
  formatSeconds,
  limitsFor,
  mimeExt,
  pickRecorderMime,
  runsKey,
  validateTarget,
  type ResolutionChoice,
} from "@/lib/compress/plan";
import type { UIStrings } from "@/lib/ui-strings";
import type { PaywallOffer } from "@/components/Paywall";
import { LimitCard, OfferCard, PaywallMoments, WaitCompare } from "@/components/Paywall";
import { track } from "@/lib/shipsite-events";
import { useAccount } from "@/components/AccountArea";

export type ToolPlan = "free" | "pro";

type Meta = {
  bytes: number;
  seconds: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
};

type Progress = {
  stage: "reading" | "encoding" | "writing";
  percent: number;
  secondsLeft: number | null;
};

type JobResult = {
  url: string;
  bytes: number;
  ext: string;
  audio: boolean;
  inBytes: number;
  name: string;
};

type PresetKey = "discord" | "whatsapp" | "email" | "wechat";

const PRESETS: Record<PresetKey, { mb: number; resolution: ResolutionChoice; label: string; href: string; date: string }> = {
  discord: { mb: 20, resolution: "720", label: "Discord — 20 MB", href: "https://discord.com", date: "2026-12-08" },
  whatsapp: { mb: 16, resolution: "720", label: "WhatsApp Status — 16 MB", href: "https://whatsapp.com", date: "2026-12-08" },
  email: { mb: 25, resolution: "720", label: "Email attachment — 25 MB", href: "https://support.google.com/mail/answer/6580", date: "2026-12-08" },
  wechat: { mb: 25, resolution: "720", label: "WeChat — 25 MB", href: "https://weixin.qq.com/", date: "2026-12-08" },
};

const ACCEPTED = ["video/mp4", "video/quicktime", "video/webm"];

function errorText(code: string, s: UIStrings): string {
  switch (code) {
    case "format-unsupported":
      return s.errorFormat;
    case "file-corrupt":
      return s.errorCorrupt;
    case "encoder-unavailable":
      return s.errorEncoder;
    case "memory":
      return s.errorMemory;
    case "timeout":
      return s.errorTimeout;
    default:
      return s.errorCorrupt;
  }
}

type CompressToolProps = {
  strings: UIStrings;
  language: string;
  siteUrl: string;
  plan: ToolPlan;
  onPlanChange?: (plan: ToolPlan) => void;
  offer: PaywallOffer | null;
  initialTargetMb?: number;
  initialResolution?: ResolutionChoice;
};

export default function CompressTool({
  strings,
  language,
  siteUrl,
  plan,
  onPlanChange,
  offer,
  initialTargetMb,
  initialResolution,
}: CompressToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [file2, setFile2] = useState<File | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [targetMb, setTargetMb] = useState(initialTargetMb ?? 10);
  const [resolution, setResolution] = useState<ResolutionChoice>(initialResolution ?? "original");
  const [bitrate, setBitrate] = useState(800);
  const [preset, setPreset] = useState<PresetKey | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<JobResult | null>(null);
  const [batchResults, setBatchResults] = useState<JobResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [localPlan, setLocalPlan] = useState<ToolPlan>(plan);
  const [runsUsed, setRunsUsed] = useState<number | null>(null);
  const [presetToast, setPresetToast] = useState<string | null>(null);
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  // Server entitlement wins once signed in; guests keep the local count.
  useEffect(() => {
    if (account.status === "signed-in") setLocalPlan(account.plan === "pro" ? "pro" : "free");
  }, [account]);
  useEffect(() => {
    if (!signedIn) return;
    fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.usage && typeof d.usage.used === "number") setRunsUsed(d.usage.used); })
      .catch(() => undefined);
  }, [signedIn]);
  // Signed-in runs are counted server-side before encoding; guests fall back
  // to the on-device count. Returns false when the server says limit hit.
  const consumeServer = async (count: number): Promise<boolean> => {
    if (!signedIn) return true;
    try {
      const r = await fetch("/api/usage/consume", {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json" }, body: JSON.stringify({ count }),
      });
      const d = await r.json().catch(() => null);
      if (r.status === 402) { setError(strings.freeLimitHit); if (d?.usage) setRunsUsed(d.usage.used); return false; }
      if (r.ok && d?.usage) setRunsUsed(d.usage.used);
      return true;
    } catch { return true; }
  };
  const [dragOver, setDragOver] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  const queueRef = useRef<File[]>([]);

  // Restore the settings a shared link carries.
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const t = parseFloat(q.get("t") || "");
      const r = q.get("r");
      const b = parseInt(q.get("b") || "", 10);
      if (Number.isFinite(t) && t >= 0.1) setTargetMb(t);
      if (r && ["original", "720", "480", "360"].includes(r)) setResolution(r as ResolutionChoice);
      if (Number.isFinite(b) && b >= 100 && b <= 20000) setBitrate(b);
    } catch {
      // no shared settings
    }
  }, []);

  // Monthly usage, counted on this device: real numbers once jobs have run.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(runsKey());
      setRunsUsed(raw ? parseInt(raw, 10) : null);
    } catch {
      setRunsUsed(null);
    }
  }, []);

  // Plan is fixed by the caller until checkout/login exist; no self-serve
  // Free/Pro switch is rendered.
  void onPlanChange;
  void setLocalPlan;

  const estimate = useMemo(() => {
    if (!meta) return targetMb;
    return estimateMb({
      targetMb,
      bitrateKbps: bitrate,
      seconds: meta.seconds,
      sourceBytes: meta.bytes,
      hasAudio: meta.hasAudio,
    });
  }, [meta, targetMb, bitrate]);

  const targetError = useMemo(() => validateTarget(targetMb), [targetMb]);

  const hasInput = Boolean(file) || (localPlan === "pro" && Boolean(file2));

  const readMetaViaVideo = useCallback(async (f: File): Promise<Meta> => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.style.cssText = "position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;";
    const url = URL.createObjectURL(f);
    video.src = url;
    document.body.appendChild(video);
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => reject(new Error("video-metadata-failed"));
        video.onerror = fail;
        video.onloadedmetadata = () => resolve();
        setTimeout(() => {
          if (video.readyState < 1) fail();
        }, 20000);
      });
      if (!Number.isFinite(video.duration) || video.duration <= 0.05 || video.videoWidth < 2 || video.videoHeight < 2) {
        throw new Error("video-metadata-failed");
      }
      return {
        bytes: f.size,
        seconds: video.duration,
        width: video.videoWidth,
        height: video.videoHeight,
        fps: 30,
        hasAudio: true,
      };
    } finally {
      video.onerror = null;
      video.onloadedmetadata = null;
      video.remove();
      URL.revokeObjectURL(url);
    }
  }, []);

  const readMeta = useCallback(async (f: File): Promise<Meta> => {
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      const d = await import("@/lib/compress/demux").then((m) => m.demux(buf));
      if (!d.video) throw new Error("no-video");
      return {
        bytes: f.size,
        seconds: d.durationUs / 1_000_000,
        width: d.video.width,
        height: d.video.height,
        fps: d.video.fps,
        hasAudio: (d.audio?.samples.length ?? 0) > 0,
      };
    } catch {
      // The container table could not be parsed here; ask the browser's own
      // decoder instead — a file it can play is a file this tool can compress.
      return readMetaViaVideo(f);
    }
  }, []);

  const onPickFile = useCallback(
    async (f: File | null) => {
      setFileError(null);
      setResult(null);
      setProgress(null);
      if (!f) {
        setFile(null);
        setMeta(null);
        return;
      }
      const name = f.name.toLowerCase();
      const okType =
        ACCEPTED.includes(f.type) || /\.(mp4|mov|webm)$/.test(name);
      if (!okType) {
        setFile(null);
        setMeta(null);
        setFileError(strings.errorFormat);
        return;
      }
      // The file is accepted the moment it is picked: the button must become
      // actionable then, not after metadata has been read (a slow or failed
      // read must never leave the primary control greyed out). Metadata is
      // read in the background for the estimate and the free-plan checks.
      setFile(f);
      setMeta(null);
      readMeta(f)
        .then((m) => {
          if (!m.width || !m.height || !(m.seconds > 0)) throw new Error("bad");
          setMeta(m);
        })
        .catch(() => {
          setFileError(strings.errorCorrupt);
        });
    },
    [readMeta, strings],
  );

  const applyPreset = (key: PresetKey) => {
    const p = PRESETS[key];
    setTargetMb(p.mb);
    setResolution(p.resolution);
    setPreset(key);
    setPresetToast(strings.presetChanged + " — " + p.label);
    setTimeout(() => setPresetToast(null), 4000);
  };

  const appendRuns = () => {
    setRunsUsed((n) => {
      const next = (n ?? 0) + 1;
      try {
        window.localStorage.setItem(runsKey(), String(next));
      } catch {
        // private mode: the count stays on screen only
      }
      return next;
    });
  };

  const runOne = useCallback(
    async (f: File, label: string, _isPrimary: boolean): Promise<JobResult> => {
      // The bench runs through the site's declared capability runner, so the
      // tool surface and the capability contract stay one implementation.
      const res = await capabilityRunners["compress-to-target"]!(
        { source: f, targetmb: String(targetMb), resolution, bitratekbps: String(bitrate) },
        {},
        (p) =>
          setProgress({
            stage: p.stage as Progress["stage"],
            percent: p.percent,
            secondsLeft: p.secondsLeft,
          }),
      );
      if (res.status !== "success" || !res.file) {
        // The runner reports the error code in `message`; the tool maps it.
        throw new EncodeError(String(res.message ?? "file-corrupt"), res.message ?? "Compression failed.");
      }
      const audioKept = res.diagnostics?.find((d) => d.label === "Audio")?.value === "kept";
      return {
        url: res.file.url,
        bytes: res.file.bytes,
        ext: res.file.name.split(".").pop() ?? "mp4",
        audio: audioKept,
        inBytes: f.size,
        name: label,
      };
    },
    [bitrate, resolution, targetMb],
  );

  const onStart = useCallback(async () => {
    setError(null);
    if (!file) {
      setError(strings.startNotReady);
      return;
    }
    if (targetError) {
      setError(strings.errorTargetSmall);
      return;
    }
    const limits = limitsFor(localPlan);
    if (localPlan === "free") {
      if (runsUsed != null && runsUsed >= limits.maxJobs) {
        setError(strings.freeLimitHit);
        return;
      }
      // Free limits are enforced client-side: 1080p / 5 minutes.
      if (meta && (meta.seconds > limits.maxSeconds || meta.width * meta.height > limits.maxPixels)) {
        setError("This clip is over the Free limits (1080p, 5 minutes). Pro removes the monthly count and raises limits to 4K and 15 minutes — see Pricing. Pro checkout opens soon.");
        return;
      }
    }
    if (!pickRecorderMime()) {
      setError(strings.errorEncoder);
      return;
    }

    if (!(await consumeServer(1))) return;
    track("task_start", { batch: false });
    try {
      const res = await runOne(file, file.name, true);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = res.url;
      setResult(res);
      track("task_complete");
      appendRuns();
    } catch (err) {
      const e = err as EncodeError;
      setError(errorText(e.code, strings));
      setProgress(null);
    }
  }, [bitrate, file, localPlan, meta, runsUsed, resolution, runOne, strings, targetError, targetMb, signedIn]);

  // Pro batch: queue every picked file, then compress them one by one.
  const onStartBatch = useCallback(async () => {
    setError(null);
    if (targetError) {
      setError(strings.errorTargetSmall);
      return;
    }
    if (!pickRecorderMime()) {
      setError(strings.errorEncoder);
      return;
    }
    const jobs: { file: File; label: string }[] = [];
    if (file) jobs.push({ file, label: file.name });
    if (file2) jobs.push({ file: file2, label: file2.name });
    if (!jobs.length) {
      setError(strings.startNotReady);
      return;
    }
    queueRef.current = jobs.map((j) => j.file);
    if (!(await consumeServer(jobs.length))) return;
    track("task_start", { batch: true, count: jobs.length });
    const results: JobResult[] = [];
    setBatchResults([]);
    for (const j of jobs) {
      try {
        const res = await runOne(j.file, j.label, false);
        results.push(res);
        setBatchResults([...results]);
        appendRuns();
      } catch (err) {
        const e = err as EncodeError;
        setError(errorText(e.code, strings));
        break;
      }
    }
    if (results.length) {
      const last = results[results.length - 1]!;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = last.url;
      setResult(last);
      track("task_complete", { batch: true, count: results.length });
    }
  }, [bitrate, file, file2, resolution, runOne, strings, targetError, targetMb, signedIn]);

  // Document title follows the job (T14).
  useEffect(() => {
    if (!progress) {
      document.title = "Video Compressor — Compress Video Online Free, No Upload";
      return;
    }
    if (progress.stage === "writing") {
      document.title = "Done! (Click to Download) — Video Compressor";
      return;
    }
    document.title = `${Math.round(progress.percent)}% ${strings.stageEncoding}… — Video Compressor`;
  }, [progress, strings]);

  const share = useCallback(async () => {
    const url = `${siteUrl}?t=${targetMb}&r=${resolution}&b=${bitrate}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Video Compressor", url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setPresetToast(strings.shareCopied);
      setTimeout(() => setPresetToast(null), 4000);
    } catch {
      setPresetToast(strings.shareCopied);
      setTimeout(() => setPresetToast(null), 4000);
    }
  }, [bitrate, resolution, siteUrl, strings, targetMb]);

  const resetResult = useCallback(() => {
    if (objectUrl.current) {
      URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = null;
    }
    setResult(null);
    setProgress(null);
    setError(null);
  }, []);

  const freeLimit = meta
    ? {
        free: meta.seconds > 300 || meta.width * meta.height > 1920 * 1080 ? 1 : 0,
        paid: 0,
        unit: strings.minutes,
      }
    : null;

  const primaryLabel = !hasInput
    ? strings.startNotReady
    : progress
      ? strings.stageEncoding
      : strings.startReady;

  const busy = Boolean(progress);

  // The capability panel states its own terminal state, so a caller (and the
  // acceptance run) can read "idle", "working", "success" or "error" from it.
  const panelState = result ? "success" : progress ? "working" : error ? "error" : targetError ? "error" : "idle";

  return (
    <PaywallMoments>
      <form
        className="bench-form"
        data-capability="compress-to-target"
        data-operation="compress-to-target"
        data-state={panelState}
        onSubmit={(e) => {
          e.preventDefault();
          if (localPlan === "pro" && (file || file2)) void onStartBatch();
          else void onStart();
        }}
      >
        <div
          className={dragOver ? "bench-drop bench-drop--drag" : "bench-drop"}
          data-tool-drop
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void onPickFile(e.dataTransfer.files?.[0] ?? null);
          }}
        >
          <input
            id="source"
            name="source"
            data-tool-input="source"
            type="file"
            accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
            className="bench-file-input"
            aria-label={strings.chooseFile}
            onChange={(e) => void onPickFile(e.target.files?.[0] ?? null)}
          />
          <div className="bench-drop-inner">
            {file ? (
              <p className="bench-file-name" data-source-info-row>
                {file.name} · {meta ? `${meta.width}×${meta.height} · ${Math.round(meta.fps)}fps · ${formatDuration(meta.seconds * 1_000_000)} · ${formatBytes(meta.bytes)}` : ""}
              </p>
            ) : (
              <>
                <svg className="bench-upload-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 16V4m0 0L7 9m5-5 5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <p className="bench-drop-title">{strings.chooseFile}</p>
                <p className="bench-drop-formats">{strings.acceptedFormats}</p>
              </>
            )}
            {fileError ? (
              <p className="bench-error" role="alert">{fileError}</p>
            ) : null}
          </div>
        </div>

        <div className="bench-controls">
          <label className="bench-field" htmlFor="targetmb">
            <span className="bench-field-label">{strings.targetLabel}</span>
            <span className="bench-target-input">
              <input
                id="targetmb"
                name="targetmb"
                data-tool-input="targetmb"
                type="number"
                inputMode="decimal"
                min={0.1}
                max={10000}
                step={0.1}
                value={targetMb}
                onChange={(e) => {
                  setTargetMb(e.target.value === "" ? 0 : parseFloat(e.target.value));
                  setPreset(null);
                }}
                aria-describedby="bench-target-hint"
              />
              <span className="bench-target-unit" id="bench-target-hint">MB</span>
            </span>
          </label>

          <label className="bench-field" htmlFor="resolution">
            <span className="bench-field-label">{strings.resolutionLabel}</span>
            <select
              id="resolution"
              name="resolution"
              data-tool-input="resolution"
              value={resolution === "original" ? "original" : `${resolution}p`}
              onChange={(e) => {
                const picked = e.target.value;
                setResolution((picked === "720p" ? "720" : picked === "480p" ? "480" : picked === "360p" ? "360" : "original") as ResolutionChoice);
              }}
            >
              <option value="original">{strings.resolutionOriginal}</option>
              <option value="720p">{strings.resolution720}</option>
              <option value="480p">{strings.resolution480}</option>
              <option value="360p">{strings.resolution360}</option>
            </select>
          </label>

          <div className="bench-field bench-field-wide">
            <label className="bench-field-label" htmlFor="bitratekbps">
              {strings.presetLabel === "Platform preset" ? "Quality" : "Quality"}
            </label>
            <span className="bench-slider">
              <input
                id="bitratekbps"
                name="bitratekbps"
                data-tool-input="bitratekbps"
                type="range"
                min={100}
                max={20000}
                step={50}
                value={bitrate}
                onChange={(e) => setBitrate(parseInt(e.target.value, 10))}
              />
              <output className="bench-slider-value" htmlFor="bitratekbps" aria-live="polite">
                {bitrate} kbps
              </output>
            </span>
          </div>

          <fieldset className="bench-presets" aria-describedby="bench-presets-label" data-capability="platform-presets">
            <legend className="bench-presets-legend" id="bench-presets-label">{strings.presetLabel}</legend>
            <div className="bench-chips">
              {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className="bench-chip"
                  data-chip
                  data-preset={key}
                  aria-pressed={preset === key}
                  onClick={() => applyPreset(key)}
                >
                  {PRESETS[key]!.label}
                </button>
              ))}
            </div>
            {preset ? (
              <p className="bench-preset-source">
                {strings.presetSourceLabel}:{" "}
                <a href={PRESETS[preset]!.href} target="_blank" rel="noopener noreferrer">
                  {PRESETS[preset]!.href.replace("https://", "")}
                </a> · {PRESETS[preset]!.date}
              </p>
            ) : null}
          </fieldset>

          <output
            className="bench-estimate"
            data-size-estimate
            data-capability="size-estimate"
            htmlFor="targetmb"
            aria-live="polite"
          >
            {strings.estimateLabel}: {estimate.toFixed(1)} MB
          </output>

          <p className="bench-limits" data-free-limits>
            {localPlan === "free"
              ? runsUsed == null
                ? strings.freeRunsLimit
                : strings.freeRunsUsed.replace("{used}", String(runsUsed)).replace("{limit}", "20")
              : `Pro: no monthly count, up to 4K and 15 minutes, ${PRO_LIMITS.batch} at a time`}
          </p>
        </div>

        {localPlan === "pro" ? (
          <div className="bench-batch">
            <input
              id="source-2"
              name="source-2"
              type="file"
              accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
              className="bench-file-input"
              onChange={(e) => void onPickFile2(e.target.files?.[0] ?? null)}
            />
            <label className="bench-batch-label" htmlFor="source-2">Second file (batch up to {PRO_LIMITS.batch})</label>
          </div>
        ) : null}

        <p className="bench-error-inline" data-error role="alert" aria-live="polite">{error ?? (targetError ? strings.errorTargetSmall : null)}</p>

        <div className="bench-actions">
          <button
            type="submit"
            className="bench-primary"
            data-tool-primary
            aria-disabled={busy || !hasInput || Boolean(targetError)}
            disabled={false}
          >
            {primaryLabel}
          </button>
        </div>

        {busy && progress ? (
          <div className="bench-progress" data-progress data-capability="cpu-chunk-encode">
            <p className="bench-stage" role="status">
              {progress.stage === "reading" ? strings.stageReading : progress.stage === "writing" ? strings.stageWriting : strings.stageEncoding}
              {progress.secondsLeft != null ? ` · ${strings.timeLeft.replace("{seconds}", String(Math.max(1, Math.round(progress.secondsLeft))))}` : ""}
            </p>
            <div
              className="bench-rail"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress.percent)}
              aria-label={strings.stageEncoding}
            >
              <span className="bench-rail-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <ol className="bench-steps">
              <li className={`bench-step ${progress.stage !== "reading" ? "is-done" : ""} ${progress.stage === "reading" ? "is-active" : ""}`} data-progress-step>{strings.stepReading}</li>
              <li className={`bench-step ${progress.stage === "encoding" || progress.stage === "writing" ? "is-done" : ""} ${progress.stage === "encoding" ? "is-active" : ""}`} data-progress-step>{strings.stepEncoding}</li>
              <li className={`bench-step ${progress.stage === "writing" ? "is-done" : ""} ${progress.stage === "writing" ? "is-active" : ""}`} data-progress-step>{strings.stepWriting}</li>
            </ol>
          </div>
        ) : null}

        {busy && progress && progress.stage === "encoding" && offer ? (
          <WaitCompare
            offer={offer}
            title={strings.waitTitle}
            freeSeconds={progress.secondsLeft ?? null}
            paidSeconds={null}
            freeLabel={strings.waitFreeLabel}
            paidLabel={strings.waitPaidLabel}
            dismissLabel={strings.dismissLabel}
            lang={language}
          />
        ) : null}
      </form>

      {result ? (
        <div className="bench-result" data-tool-output data-capability="result-preview-download">
          <div className="bench-numbers">
            <figure className="bench-number">
              <figcaption>{strings.resultOriginal}</figcaption>
              <strong>{formatBytes(result.inBytes)}</strong>
            </figure>
            <figure className="bench-number">
              <figcaption>{strings.resultCompressed}</figcaption>
              <strong>{formatBytes(result.bytes)}</strong>
            </figure>
            <figure className="bench-number">
              <figcaption>{strings.resultSaved}</figcaption>
              <strong>{Math.max(0, result.inBytes - result.bytes) > 0 ? `−${formatBytes(Math.max(0, result.inBytes - result.bytes))}` : "0 MB"}</strong>
            </figure>
          </div>

          <p className="bench-result-file">
            {strings.resultFile} <strong>compressed.{result.ext}</strong>
          </p>
          <video
            ref={videoRef}
            className="bench-preview"
            data-tool-preview
            src={objectUrl.current ?? undefined}
            controls
            playsInline
            preload="metadata"
            aria-label={strings.previewAria}
          />
          <p className="bench-audio-note">
            {result.audio ? strings.audioKept : strings.audioDropped}
          </p>
          <div className="bench-result-actions">
            <a className="bench-primary bench-download" data-tool-download href={objectUrl.current ?? undefined} download={`compressed.${result.ext}`}>
              {strings.download.replace("MP4", result.ext.toUpperCase())}
            </a>
            <button type="button" className="bench-link" onClick={() => void share()}>{strings.shareLabel}</button>
            <button type="button" className="bench-link" onClick={resetResult}>{strings.again}</button>
          </div>
          {offer ? (
            <OfferCard
              moment="result"
              offer={offer}
              title="More to compress?"
              bullets={["Batch up to 5 files at once", "No monthly count", "Up to 4K and 15 minutes"]}
              headingLevel={3}
            />
          ) : null}
        </div>
      ) : null}

      {localPlan === "pro" && batchResults.length > 1 ? (
        <div className="bench-batch-results" data-batch-results>
          {batchResults.map((r, i) => (
            <div key={i} className="bench-batch-row" data-batch-result>
              <span className="bench-batch-name">{r.name}</span>
              <span className="bench-batch-nums">
                {formatBytes(r.inBytes)} → {formatBytes(r.bytes)}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {freeLimit && freeLimit.free > 0 && offer ? (
        <LimitCard
          offer={offer}
          title="Free plan limits"
          limit={{ free: 1, paid: 0, unit: strings.minutes }}
          freeLabel="Free: 1080p and 5 minutes"
          paidLabel="Pro: 4K and 15 minutes"
          workaround={strings.freeLimitWorkaround}
        />
      ) : null}

      {presetToast ? <p className="bench-toast" role="status">{presetToast}</p> : null}
    </PaywallMoments>
  );

  async function onPickFile2(f: File | null) {
    setFileError(null);
    if (!f) {
      setFile2(null);
      return;
    }
    try {
      const m = await readMeta(f);
      setFile2(f);
      void m;
    } catch {
      setFile2(null);
      setFileError(strings.errorCorrupt);
    }
  }
}
