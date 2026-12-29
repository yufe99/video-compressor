"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EncodeError } from "@/lib/compress/encode";
import { capabilityRunners } from "@/lib/capabilities";
import {
  FREE_LIMITS,
  PRESET_TARGET_5MB_MB,
  PRESET_TARGET_25MB_MB,
  limitsFor as tierLimitsFor,
  type Tier,
  estimateMb,
  formatBytes,
  formatDuration,
  formatSeconds,
  mimeExt,
  pickRecorderMime,
  runsKey,
  validateTarget,
  type ResolutionChoice,
} from "@/lib/compress/plan";
import type { UIStrings } from "@/lib/ui-strings";
import type { PaywallOffer } from "@/components/Paywall";
import { LimitCard, PaywallMoments, WaitCompare } from "@/components/Paywall";
import { track } from "@/lib/shipsite-events";
import { CHECKOUT_OFFER, checkoutAmount, checkoutHref } from "@/lib/checkout";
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

type PresetKey = "mb5" | "mb25" | "discord" | "whatsapp" | "email" | "wechat";

// The 5 MB preset targets 4.5 MB and the 25 MB preset targets 24 MB so each
// export lands safely under its limit; every other preset keeps the target it
// always had.
const PRESETS: Record<PresetKey, { mb: number; resolution: ResolutionChoice; label: string; href?: string; date?: string }> = {
  mb5: { mb: PRESET_TARGET_5MB_MB, resolution: "720", label: "5 MB (4.5 MB target)" },
  mb25: { mb: PRESET_TARGET_25MB_MB, resolution: "720", label: "25 MB (24 MB target)" },
  discord: { mb: 20, resolution: "720", label: "Discord — 20 MB", href: "https://discord.com", date: "2026-12-08" },
  whatsapp: { mb: 16, resolution: "720", label: "WhatsApp Status — 16 MB", href: "https://whatsapp.com", date: "2026-12-08" },
  email: { mb: 25, resolution: "720", label: "Email attachment — 25 MB", href: "https://support.google.com/mail/answer/6580", date: "2026-12-08" },
  wechat: { mb: 25, resolution: "720", label: "WeChat — 25 MB", href: "https://weixin.qq.com/", date: "2026-12-08" },
};

// Links elsewhere on a page (for example the "back to the tool" section on
// the 25MB page) can name a preset by key, alias or target size.
const PRESET_ALIASES: Record<string, PresetKey> = {
  "5": "mb5",
  "5mb": "mb5",
  mb5: "mb5",
  target5: "mb5",
  preset5: "mb5",
  "25": "mb25",
  "25mb": "mb25",
  "mb25": "mb25",
  "target25": "mb25",
  "preset25": "mb25",
  discord: "discord",
  whatsapp: "whatsapp",
  email: "email",
  wechat: "wechat",
};

function presetForTarget(mb: number | null | undefined): PresetKey | null {
  if (mb == null || !Number.isFinite(mb)) return null;
  for (const key of Object.keys(PRESETS) as PresetKey[]) {
    if (Math.abs(PRESETS[key]!.mb - mb) < 0.001) return key;
  }
  return null;
}

function presetFromAlias(raw: string | null | undefined): PresetKey | null {
  if (!raw) return null;
  const k = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!k) return null;
  return PRESET_ALIASES[k] ?? presetForTarget(parseFloat(raw));
}

// QuickTime files reach the picker under several MIME spellings
// (video/quicktime from macOS/iOS, video/x-quicktime or video/mov from some
// recorders, video/m4v for the M4V variant) and just as often with no type
// at all — the extension check below catches those.
const ACCEPTED = ["video/mp4", "video/quicktime", "video/x-quicktime", "video/mov", "video/m4v", "video/webm"];
const ACCEPTED_EXT = /\.(mp4|mov|qt|m4v|webm)$/;
// Shared by the picker and the drop zone, so MOV/QuickTime is offered by name
// in the file dialog as well as accepted when it is dragged in.
const ACCEPTED_ATTR =
  "video/mp4,video/quicktime,video/x-quicktime,video/mov,video/m4v,video/webm,.mp4,.mov,.qt,.m4v,.webm";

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
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [targetMb, setTargetMb] = useState(initialTargetMb ?? 10);
  const [resolution, setResolution] = useState<ResolutionChoice>(initialResolution ?? "original");
  const [bitrate, setBitrate] = useState(800);
  const [preset, setPreset] = useState<PresetKey | null>(() => presetForTarget(initialTargetMb));
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<JobResult | null>(null);
  const [batchResults, setBatchResults] = useState<JobResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tier, setTier] = useState<Tier>(plan === "pro" ? "monthly" : "free");
  const localPlan: ToolPlan = tier === "free" ? "free" : "pro";
  const limits = tierLimitsFor(tier);
  const [runsUsed, setRunsUsed] = useState<number | null>(null);
  const [presetToast, setPresetToast] = useState<string | null>(null);
  const account = useAccount();
  const signedIn = account.status === "signed-in";
  const [checkoutVariant, setCheckoutVariant] = useState<string | undefined>(() => {
    const fromOffer = (offer as { variant?: unknown } | null)?.variant;
    return typeof fromOffer === "string" && fromOffer.trim() ? fromOffer.trim() : undefined;
  });
  useEffect(() => {
    const fromOffer = (offer as { variant?: unknown } | null)?.variant;
    if (typeof fromOffer === "string" && fromOffer.trim()) {
      setCheckoutVariant(fromOffer.trim());
      return;
    }
    try {
      const params = new URLSearchParams(window.location.search);
      const value = params.get("variant") ?? params.get("v") ?? "";
      setCheckoutVariant(value && /^[a-z0-9][a-z0-9_.-]{0,39}$/i.test(value) ? value : undefined);
    } catch {
      setCheckoutVariant(undefined);
    }
  }, [offer]);
  // Server entitlement wins once signed in; guests keep the local count.
  useEffect(() => {
    if (account.status === "signed-in") setTier(account.tier === "yearly" ? "yearly" : account.tier === "monthly" ? "monthly" : "free");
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
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          count,
          durationSec: meta?.seconds ?? null,
          outputHeight: limits.maxOutputHeight,
          exactTarget: tier !== "free" && preset == null,
        }),
      });
      const d = await r.json().catch(() => null);
      if (r.status === 402) {
        setError(tier === "free" ? strings.freeLimitHit : "You have used your 200 Pro Monthly compressions this month. Pro Yearly is unlimited — see Pricing.");
        if (d?.usage) setRunsUsed(d.usage.used);
        return false;
      }
      if (r.status === 403) { setError("That job is over your plan limits — see Pricing for what each plan allows."); return false; }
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
      const p = q.get("preset") ?? q.get("p");
      if (Number.isFinite(t) && t >= 0.1) {
        setTargetMb(t);
        const matched = presetForTarget(t);
        if (matched) setPreset(matched);
      }
      if (r && ["original", "720", "480", "360"].includes(r)) setResolution(r as ResolutionChoice);
      if (Number.isFinite(b) && b >= 100 && b <= 20000) setBitrate(b);
      const key = presetFromAlias(p);
      if (key) {
        setTargetMb(PRESETS[key]!.mb);
        setResolution(PRESETS[key]!.resolution);
        setPreset(key);
      } else if (
        !Number.isFinite(t) &&
        initialTargetMb == null &&
        /compress-video-to-5mb/.test(window.location.pathname || "")
      ) {
        // The 5MB page's own preset: a 4.5MB target that lands under 5MB.
        setTargetMb(PRESETS.mb5.mb);
        setResolution(PRESETS.mb5.resolution);
        setPreset("mb5");
      } else if (
        !Number.isFinite(t) &&
        initialTargetMb == null &&
        /compress-video-to-25mb/.test(window.location.pathname || "")
      ) {
        // The 25MB page's own preset: a 24MB target that lands under the limit.
        setTargetMb(PRESETS.mb25.mb);
        setResolution(PRESETS.mb25.resolution);
        setPreset("mb25");
      }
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

  const hasInput = Boolean(file) || (localPlan === "pro" && extraFiles.length > 0);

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
      const okType = ACCEPTED.includes(f.type) || ACCEPTED_EXT.test(name);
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

  const applyPreset = useCallback(
    (key: PresetKey, announce = true) => {
      const p = PRESETS[key]!;
      setTargetMb(p.mb);
      setResolution(p.resolution);
      setPreset(key);
      if (announce) {
        setPresetToast(strings.presetChanged + " — " + p.label);
        setTimeout(() => setPresetToast(null), 4000);
      }
    },
    [strings],
  );

  // The "back to the tool" section on a size-targeted page can carry
  // data-tool-preset / data-preset / data-preset-target; selecting it here
  // makes that link land on the same preset the tool is preset to.
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      const node = ev.target as Element | null;
      const el =
        node && typeof node.closest === "function"
          ? node.closest("[data-tool-preset], [data-preset], [data-preset-target]")
          : null;
      if (!el || el.closest("form.bench-form")) return;
      const key =
        presetFromAlias(el.getAttribute("data-tool-preset")) ??
        presetFromAlias(el.getAttribute("data-preset")) ??
        presetFromAlias(el.getAttribute("data-preset-target"));
      if (!key) return;
      applyPreset(key);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [applyPreset]);

  // A hash link such as #tool?preset=25mb or #tool?t=24 also selects it.
  useEffect(() => {
    const applyHash = () => {
      const hash = window.location.hash || "";
      const idx = hash.indexOf("?");
      if (idx < 0) return;
      const q = new URLSearchParams(hash.slice(idx + 1));
      const key = presetFromAlias(q.get("preset") ?? q.get("p") ?? q.get("t"));
      if (key) applyPreset(key, false);
    };
    window.addEventListener("hashchange", applyHash);
    applyHash();
    return () => window.removeEventListener("hashchange", applyHash);
  }, [applyPreset]);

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
        { source: f, targetmb: String(targetMb), resolution, bitratekbps: String(bitrate), watermark: limits.watermark ? "true" : "false", maxoutputheight: String(limits.maxOutputHeight) },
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
    [bitrate, resolution, targetMb, limits.watermark, limits.maxOutputHeight],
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
    if (limits.maxJobs > 0 && runsUsed != null && runsUsed >= limits.maxJobs) {
      setError(tier === "free" ? strings.freeLimitHit : "You have used your 200 Pro Monthly compressions this month. Pro Yearly is unlimited — see Pricing.");
      return;
    }
    if (meta && meta.seconds > limits.maxSeconds) {
      setError(
        tier === "free"
          ? "This clip is over the Free limit (5 minutes, 720p output). Pro Monthly raises it to 15 minutes and 4K, Pro Yearly to 30 minutes — see Pricing."
          : tier === "monthly"
            ? "This clip is over the Pro Monthly limit (15 minutes). Pro Yearly raises it to 30 minutes — see Pricing."
            : "This clip is over the Pro Yearly limit (30 minutes).",
      );
      return;
    }
    if (tier !== "free" && meta && meta.width * meta.height > limits.maxPixels) {
      setError("This source is over the 4K ceiling on Pro plans.");
      return;
    }
    if (tier === "free" && preset == null && initialTargetMb == null) {
      setError("Free uses preset target sizes — pick Discord, WhatsApp or Email above. Exact custom target sizes are a Pro feature.");
      return;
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
  }, [bitrate, file, tier, limits, meta, runsUsed, resolution, runOne, strings, targetError, targetMb, signedIn, preset, initialTargetMb]);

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
    for (const f of extraFiles) jobs.push({ file: f, label: f.name });
    if (jobs.length > limits.batch) {
      setError(`Your plan runs up to ${limits.batch} videos in one batch.`);
      return;
    }
    if (limits.maxJobs > 0 && runsUsed != null && runsUsed + jobs.length > limits.maxJobs) {
      setError("That batch would pass your monthly compression count — see Pricing.");
      return;
    }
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
  }, [bitrate, file, extraFiles, limits, runsUsed, resolution, runOne, strings, targetError, targetMb, signedIn]);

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
        free: tier === "free" && meta.seconds > FREE_LIMITS.maxSeconds ? 1 : 0,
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
          if (localPlan === "pro" && (file || extraFiles.length)) void onStartBatch();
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
            accept={ACCEPTED_ATTR}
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
                <p className="bench-drop-formats" data-drop-formats>
                  MOV / QuickTime (.mov, .qt), MP4, M4V and WebM are accepted — the file stays on this
                  device and comes back as an MP4.
                </p>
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
                disabled={tier === "free"}
                title={tier === "free" ? "Free uses preset target sizes — exact custom sizes are a Pro feature" : undefined}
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
              <option value="original" disabled={tier === "free"}>{strings.resolutionOriginal}{tier === "free" ? " (Pro)" : ""}</option>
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
                  data-preset-target={PRESETS[key]!.mb}
                  aria-pressed={preset === key}
                  onClick={() => applyPreset(key)}
                >
                  {PRESETS[key]!.label}
                </button>
              ))}
            </div>
            {preset && PRESETS[preset]!.href ? (
              <p className="bench-preset-source">
                {strings.presetSourceLabel}:{" "}
                <a href={PRESETS[preset]!.href} target="_blank" rel="noopener noreferrer">
                  {PRESETS[preset]!.href!.replace("https://", "")}
                </a>
                {PRESETS[preset]!.date ? ` · ${PRESETS[preset]!.date}` : ""}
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
            {tier === "free"
              ? runsUsed == null
                ? strings.freeRunsLimit
                : strings.freeRunsUsed.replace("{used}", String(runsUsed)).replace("{limit}", String(FREE_LIMITS.maxJobs))
              : tier === "monthly"
                ? `Pro Monthly: ${runsUsed ?? 0} / ${limits.maxJobs} compressions this month, up to 4K and 15 minutes, batch of ${limits.batch}, no watermark`
                : `Pro Yearly: unlimited compressions, up to 4K and 30 minutes, batch of ${limits.batch}, no watermark`}
          </p>
        </div>

        {localPlan === "pro" ? (
          <div className="bench-batch">
            <input
              id="source-2"
              name="source-2"
              type="file"
              multiple
              accept={ACCEPTED_ATTR}
              className="bench-file-input"
              onChange={(e) => void onPickExtraFiles(e.target.files)}
            />
            <label className="bench-batch-label" htmlFor="source-2">
              Add more files (batch up to {limits.batch}){extraFiles.length ? ` — ${extraFiles.length} added` : ""}
            </label>
          </div>
        ) : null}

        <p className="bench-error-inline" data-error role="alert" aria-live="polite">{error ?? (targetError ? strings.errorTargetSmall : null)}</p>

        <div className="bench-actions">
          <button
            type="submit"
            className="bench-primary"
            data-tool-primary
            data-shipsite-moment="tool_start"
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
        <div className="bench-result" data-tool-output data-capability="result-preview-download" data-shipsite-moment="result">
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
            <figure className="bench-number" data-result-ratio>
              <figcaption>Compression ratio</figcaption>
              <strong>
                {result.bytes > 0 && result.inBytes > 0
                  ? `${(result.inBytes / result.bytes).toFixed(result.inBytes / result.bytes >= 10 ? 0 : 1)}×`
                  : "—"}
              </strong>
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
            <section
              className="bench-paywall"
              data-shipsite-paywall=""
              data-shipsite-moment="result"
              data-shipsite-offer={CHECKOUT_OFFER}
              data-shipsite-variant={checkoutVariant}
            >
              <h3 className="bench-paywall-title">More to compress?</h3>
              <ul className="bench-paywall-list">
                <li>No watermark</li>
                <li>Exact custom target size</li>
                <li>Up to 4K, batch runs</li>
              </ul>
              <div className="bench-result-actions">
                <a
                  className="bench-primary"
                  data-shipsite-cta="checkout"
                  data-shipsite-moment="result"
                  data-shipsite-offer={CHECKOUT_OFFER}
                  data-shipsite-variant={checkoutVariant}
                  href={checkoutHref("monthly")}
                >
                  Pro — ${checkoutAmount("monthly")}/month
                </a>
                <a
                  className="bench-link"
                  data-shipsite-cta="checkout"
                  data-shipsite-moment="result"
                  data-shipsite-offer={CHECKOUT_OFFER}
                  data-shipsite-variant={checkoutVariant}
                  href={checkoutHref("yearly")}
                >
                  Pro — ${checkoutAmount("yearly")}/year
                </a>
              </div>
              <p className="bench-paywall-terms">$4.99/month or $39/year. Cancel anytime.</p>
            </section>
          ) : null}
          <LeadCapture />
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
              <a className="bench-link" href={r.url} download={`compressed-${i + 1}.${r.ext}`}>Download</a>
            </div>
          ))}
        </div>
      ) : null}

      {freeLimit && freeLimit.free > 0 && offer ? (
        <LimitCard
          offer={offer}
          title="Free plan limits"
          limit={{ free: 1, paid: 0, unit: strings.minutes }}
          freeLabel="Free: 720p output, 5 minutes, watermark"
          paidLabel="Pro: 4K, 15–30 minutes, no watermark"
          workaround={strings.freeLimitWorkaround}
        />
      ) : null}

      {presetToast ? <p className="bench-toast" role="status">{presetToast}</p> : null}
    </PaywallMoments>
  );

  async function onPickExtraFiles(list: FileList | null) {
    setFileError(null);
    if (!list?.length) {
      setExtraFiles([]);
      return;
    }
    const picked = Array.from(list).slice(0, Math.max(0, limits.batch - 1));
    const ok: File[] = [];
    for (const f of picked) {
      try {
        const m = await readMeta(f);
        if (m.seconds > limits.maxSeconds) {
          setFileError(`"${f.name}" is over your plan's clip-length limit and was skipped.`);
          continue;
        }
        ok.push(f);
      } catch {
        setFileError(strings.errorCorrupt);
      }
    }
    setExtraFiles(ok);
  }
}

// Email capture under the compression result. Posts to /api/lead, which
// stores one record per email in R2 (leads/<email>.json) — no fake form.
function LeadCapture() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setStatus("Saving…");
    try {
      const res = await fetch("/api/lead", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), source: "result" }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setStatus("Saved — we’ll email you about product updates.");
        setEmail("");
      } else {
        setStatus(data.error === "invalid_email" ? "Please enter a valid email address." : "Could not save right now — please try again.");
      }
    } catch {
      setStatus("Could not save right now — please try again.");
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)} style={{ borderTop: "1px solid var(--line, #e5e7eb)", marginTop: 18, paddingTop: 16 }}>
      <p style={{ margin: 0, fontWeight: 600 }}>Compress often?</p>
      <p style={{ margin: "4px 0 0", fontSize: 14, opacity: 0.75 }}>
        Leave your email for occasional product updates — new presets and tools, nothing else.
      </p>
      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <input
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          autoComplete="email"
          aria-label="Email address"
          style={{ flex: "1 1 200px", minHeight: 44, border: "1px solid var(--line, #d1d5db)", borderRadius: 10, padding: "10px 14px", font: "inherit", background: "#fff", color: "#111" }}
        />
        <button type="submit" className="bench-primary" style={{ minHeight: 44 }}>
          Notify me
        </button>
      </div>
      <p role="status" aria-live="polite" style={{ fontSize: 14, margin: "8px 0 0", minHeight: "1.2em" }}>
        {status}
      </p>
    </form>
  );
}
