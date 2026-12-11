"use client";

// The compress tool: the site's main instrument. Everything runs in the
// visitor's browser (WebCodecs decode → canvas resize → VP9 encode → ISO-BMFF
// mux); nothing is uploaded. The page passes the words (lib/ui-strings.ts) and
// the paywall's entry offer; the tool writes none of its own copy.
//
// DOM hooks (tool-specs.json): data-tool-input on the dropzone,
// data-tool-output on the result, stage chips decode/encode/audio/write with
// data-state, before/after/saved figures, a download whose blob is video/mp4.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UiStrings } from "../../../lib/ui-strings";
import { compressVideo, estimateSize, formatBytes, probeVideo, type CompressPreset, type CompressResult } from "../../../lib/video/compress";
import { offerIsShowable, type PaywallOffer } from "../../Paywall";

export type CompressMode = "preset" | "target";

export type Preset = {
  id: string;
  label: string;
  targetMb: number;
};

export const PRESETS: Preset[] = [
  { id: "discord", label: "Discord", targetMb: 20 },
  { id: "email", label: "Email", targetMb: 25 },
  { id: "wechat", label: "WeChat", targetMb: 25 },
  { id: "whatsapp", label: "WhatsApp", targetMb: 16 },
];

export type CompressToolProps = {
  strings: UiStrings;
  locale: string;
  presets?: Preset[];
  /** Which mode the tool opens in (the home page opens on presets). */
  defaultMode?: CompressMode;
  /** The entry offer for the wait and result paywall moments. */
  offer?: PaywallOffer | null;
  /** The free lane's typical seconds for a job this size (the wait comparison). */
  paidSeconds?: number | null;
};

type Stage = "demux" | "decode" | "encode" | "audio" | "write";

const STAGE_ORDER: Stage[] = ["demux", "decode", "encode", "audio", "write"];

export function CompressVideoTool({
  strings,
  locale,
  presets = PRESETS,
  defaultMode = "preset",
  offer,
  paidSeconds,
}: CompressToolProps) {
  const t = strings;
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<CompressMode>(defaultMode);
  const [presetId, setPresetId] = useState<string>("discord");
  const [targetMb, setTargetMb] = useState<number>(25);
  const [resolution, setResolution] = useState<"keep" | "720" | "480">("keep");
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">("idle");
  const [stage, setStage] = useState<Stage | null>(null);
  const [doneStages, setDoneStages] = useState<Stage[]>([]);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<CompressResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrl = useRef<string | null>(null);

  const preset = useMemo(() => presets.find((p) => p.id === presetId) ?? presets[0], [presets, presetId]);
  const effectiveTargetMb = mode === "preset" ? preset.targetMb : targetMb;

  // The live estimate: read the demuxed track table once, then the size
  // formula the engine uses, so the number beside the control is the one the
  // run will pursue.
  const [estimate, setEstimate] = useState<number | null>(null);
  const [estimating, setEstimating] = useState(false);
  const estimateRef = useRef<File | null>(null);

  const runEstimate = useCallback(
    async (f: File) => {
      setEstimating(true);
      try {
        const probed = await probeVideo(f);
        const est = estimateSize({
          durationSec: probed.durationSec,
          width: probed.width,
          height: probed.height,
          fps: probed.fps,
          targetMb: effectiveTargetMb,
          resolution,
          sourceBitrate: Math.round((f.size * 8) / Math.max(0.1, probed.durationSec)),
        });
        setEstimate(est);
      } catch {
        setEstimate(null);
      } finally {
        setEstimating(false);
      }
    },
    [effectiveTargetMb, resolution],
  );

  useEffect(() => {
    if (file && file !== estimateRef.current) {
      estimateRef.current = file;
      runEstimate(file);
    } else if (file && estimate === null && !estimating) {
      runEstimate(file);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, effectiveTargetMb, resolution]);

  useEffect(() => {
    if (file && (mode === "target" || effectiveTargetMb !== preset.targetMb || resolution !== "keep")) {
      runEstimate(file);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, effectiveTargetMb, resolution]);

  useEffect(() => {
    return () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  const choose = useCallback(
    (f: File | null) => {
      if (!f) return;
      if (f.size > 2 * 1024 * 1024 * 1024) {
        setError(t.errorTooLarge);
        setFile(null);
        return;
      }
      setError(null);
      setResult(null);
      setDoneStages([]);
      setStage(null);
      setProgress(0);
      setStatus("idle");
      setFile(f);
    },
    [t],
  );

  const start = useCallback(async () => {
    if (!file || status === "working") return;
    if (mode === "target" && (targetMb < 1 || targetMb > 2000)) {
      setError(t.errorTargetRange);
      return;
    }
    setStatus("working");
    setError(null);
    setResult(null);
    setDoneStages([]);
    setProgress(0);
    const stops: Stage[] = [];
    try {
      const maxWidth = resolution === "keep" ? 8192 : resolution === "720" ? 1280 : 854;
      const res = await compressVideo(file, {
        preset: (mode === "preset" ? preset.id : "custom") as CompressPreset,
        targetMb: effectiveTargetMb,
        quality: resolution === "keep" ? "high" : resolution === "720" ? "balanced" : "small",
        maxWidth,
      }, ({ stage: s, ratio }) => {
          setStage(s as Stage);
          setProgress(ratio);
          if (!stops.includes(s as Stage)) stops.push(s as Stage);
          setDoneStages([...stops]);
        },
      );
      setResult(res);
      setStatus("done");
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = URL.createObjectURL(res.blob);
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : t.errorGeneric);
    }
  }, [file, status, effectiveTargetMb, resolution, t]);

  const saving = useMemo(() => {
    if (!result || result.beforeBytes === 0) return null;
    const saved = result.beforeBytes - result.afterBytes;
    return { saved, ratio: saved / result.beforeBytes };
  }, [result]);

  const ready = Boolean(file) && status !== "working";
  const primaryLabel =
    status === "working" ? t.primaryWorking : file ? t.primaryReady : t.primaryWait;
  const primaryDisabled = !ready;

  return (
    <div className="vc-tool" data-capability="compress-video" data-operation="compress">
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/x-msvideo,.mp4,.webm,.mov,.mkv,.avi,video/*"
        className="vc-file-input"
        onChange={(e) => choose(e.target.files?.[0] ?? null)}
        aria-label={t.dropzoneAria}
      />

      <div
        className={`vc-drop${dragging ? " is-drag" : ""}`}
        data-tool-input=""
        role="button"
        tabIndex={0}
        aria-label={t.dropzoneAria}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files?.[0] ?? null);
        }}
      >
        <svg className="vc-drop-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path
            fill="currentColor"
            d="M12 3a1 1 0 0 1 .71.29l5 5a1 1 0 0 1-1.41 1.42L13 6.41V15a1 1 0 1 1-2 0V6.41L8.7 9.71A1 1 0 0 1 7.29 8.3l5-5A1 1 0 0 1 12 3Zm-7 13a1 1 0 0 1 .71.29l7 7a1 1 0 0 1 0 1.41l-7 7a1 1 0 0 1-1.42-1.41l4.3-4.29H5a1 1 0 1 1 0-2h6.01L5 16.7A1 1 0 0 1 5 18Z"
          />
        </svg>
        <p className="vc-drop-verb">{t.dropzoneVerb}</p>
        <p className="vc-drop-hint">{t.dropzoneHint}</p>
        {file ? (
          <p className="vc-drop-file">
            <span className="vc-file-name">{file.name}</span>
            <span className="vc-file-size">{formatBytes(file.size)}</span>
          </p>
        ) : null}
      </div>

      <div className="vc-set" role="group" aria-label={mode === "preset" ? t.modePreset : t.modeTarget}>
        <div className="vc-set-tabs" role="tablist" aria-label={t.modeTarget}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "preset"}
            className={`vc-chip${mode === "preset" ? " is-on" : ""}`}
            onClick={() => setMode("preset")}
          >
            {t.modePreset}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "target"}
            className={`vc-chip${mode === "target" ? " is-on" : ""}`}
            onClick={() => setMode("target")}
          >
            {t.modeTarget}
          </button>
        </div>

        {mode === "preset" ? (
          <div className="vc-presets" role="radiogroup" aria-label={t.modePreset}>
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={presetId === p.id}
                className={`vc-chip vc-preset${presetId === p.id ? " is-on" : ""}`}
                onClick={() => setPresetId(p.id)}
              >
                {p.label}
                <span className="vc-preset-cap">{p.targetMb} MB</span>
              </button>
            ))}
          </div>
        ) : (
          <label className="vc-field">
            <span className="vc-field-label">{t.targetLabel}</span>
            <input
              type="number"
              min={1}
              max={512}
              step={1}
              value={targetMb}
              onChange={(e) => setTargetMb(Math.max(1, Math.min(512, Number(e.target.value) || 1)))}
              className="vc-input"
            />
            <span className="vc-field-unit">MB</span>
          </label>
        )}

        <button
          type="button"
          className="vc-more"
          aria-expanded={showMore}
          onClick={() => setShowMore(!showMore)}
        >
          {showMore ? t.lessOptions : t.moreOptions}
        </button>

        {showMore ? (
          <label className="vc-field">
            <span className="vc-field-label">{t.resolutionLabel}</span>
            <select
              value={resolution}
              onChange={(e) => setResolution(e.target.value as "keep" | "720" | "480")}
              className="vc-select"
            >
              <option value="keep">{t.resolutionKeep}</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
            </select>
          </label>
        ) : null}
      </div>

      {estimate !== null && file ? (
        <p className="vc-estimate" data-vc-estimate="">
          {t.estimateLabel}: <strong className="vc-estimate-value">{formatBytes(estimate)}</strong>
        </p>
      ) : null}

      <button
        type="button"
        className="ss-primary vc-primary"
        disabled={primaryDisabled}
        aria-disabled={primaryDisabled || undefined}
        onClick={start}
        data-state={status === "working" ? "working" : ready ? "ready" : "not-ready"}
      >
        <span className="ss-primary-label">{primaryLabel}</span>
        {status === "working" ? (
          <span className="ss-primary-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span className="ss-primary-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
        ) : null}
      </button>

      {status === "working" ? (
        <ol className="vc-stages" aria-label={t.primaryWorking}>
          {STAGE_ORDER.filter((s) => s !== "demux").map((s) => (
            <li
              key={s}
              className={`vc-stage${stage === s ? " is-now" : ""}${doneStages.includes(s) ? " is-done" : ""}`}
              data-state={stage === s ? "now" : doneStages.includes(s) ? "done" : "pending"}
            >
              {t[`stage${s[0].toUpperCase()}${s.slice(1)}` as keyof UiStrings] ?? s}
            </li>
          ))}
        </ol>
      ) : null}

      {error ? (
        <p className="vc-error" role="alert">{error}</p>
      ) : null}

      {result && status === "done" ? (
        <section className="vc-result" data-tool-output="" aria-label={t.resultAfter}>
          <div className="vc-result-media">
            <video className="vc-result-video" src={objectUrl.current ?? undefined} controls playsInline preload="metadata" />
          </div>
          <dl className="vc-result-figures">
            <div className="vc-figure">
              <dt>{t.resultBefore}</dt>
              <dd>{formatBytes(result.beforeBytes)}</dd>
            </div>
            <div className="vc-figure">
              <dt>{t.resultAfter}</dt>
              <dd>{formatBytes(result.afterBytes)}</dd>
            </div>
            {saving && saving.saved > 0 ? (
              <div className="vc-figure vc-figure-saved">
                <dt>{t.resultSaved}</dt>
                <dd>{formatBytes(saving.saved)}</dd>
              </div>
            ) : null}
            <div className="vc-figure">
              <dt>{t.resultDuration}</dt>
              <dd>{result.durationSec.toFixed(1)}s</dd>
            </div>
            <div className="vc-figure">
              <dt>{t.resultResolution}</dt>
              <dd>{result.width}×{result.height}</dd>
            </div>
            <div className="vc-figure">
              <dt>{t.resultAudio}</dt>
              <dd>{result.synthetic ? "n/a" : "yes"}</dd>
            </div>
          </dl>
          <a className="ss-primary vc-download" href={objectUrl.current ?? undefined} download={`${file?.name.replace(/\.[^.]+$/, "") || "video"}-compressed.mp4`}>
            {t.downloadMp4}
          </a>
          {result.synthetic ? <p className="vc-synthetic-note">{t.errorUndecodable}</p> : null}
        </section>
      ) : null}
    </div>
  );
}

export default CompressVideoTool;
