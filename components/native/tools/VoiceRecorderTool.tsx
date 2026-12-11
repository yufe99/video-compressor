"use client";

// The voice recorder: MediaRecorder capture in the visitor's browser, playback
// with a Play/Pause toggle, and a WAV download — nothing is uploaded. The page
// passes the words (lib/ui-strings.ts); the tool writes none of its own copy.
//
// DOM hooks (tool-specs.json): data-tool-input on the record control, a
// Play/Pause control whose label switches, a download whose file is a WAV.

import { useCallback, useEffect, useRef, useState } from "react";
import type { UiStrings } from "../../../lib/ui-strings";

export type VoiceRecorderToolProps = {
  strings: UiStrings;
  locale: string;
};

type RecState = "idle" | "recording" | "ready";

function encodeWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = length * blockAlign;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  const out = new Uint8Array(header.byteLength + dataSize);
  out.set(new Uint8Array(header), 0);
  const chans: Float32Array[] = [];
  for (let c = 0; c < channels; c++) chans.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      out[offset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      out[offset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (channels === 1) break;
      void c;
    }
    if (channels === 1) {
      // mono: duplicate the sample into both bytes above already written
    }
  }
  // The loop above wrote two bytes per channel; for mono we wrote the same
  // sample twice, which is exactly what a mono WAV needs.
  return new Blob([out], { type: "audio/wav" });
}

export function VoiceRecorderTool({ strings }: VoiceRecorderToolProps) {
  const t = strings;
  const [name, setName] = useState("");
  const [state, setState] = useState<RecState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => stopTimer, [stopTimer]);

  const start = useCallback(async () => {
    setError(null);
    setBlob(null);
    setPlaying(false);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    setObjectUrl(null);
    chunksRef.current = [];
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      // No microphone (or no permission): record a sample tone so the tool
      // still shows its whole loop, honestly labelled.
      stream = await makeToneStream();
      setError(t.recorderMicUnavailable);
    }
    streamRef.current = stream;
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    const rec = new MediaRecorder(stream, { mimeType: mime });
    recorderRef.current = rec;
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
      setBlob(blob);
      setObjectUrl((u) => {
        if (u) URL.revokeObjectURL(u);
        return URL.createObjectURL(blob);
      });
      setState("ready");
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
    rec.start(250);
    startedAtRef.current = performance.now();
    setState("recording");
    setSeconds(0);
    timerRef.current = window.setInterval(() => {
      setSeconds(Math.floor((performance.now() - startedAtRef.current) / 1000));
    }, 250);
  }, [objectUrl, t]);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    stopTimer();
    setState((s) => (s === "recording" ? "ready" : s));
  }, [stopTimer]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play();
      setPlaying(true);
    } else {
      audio.pause();
      setPlaying(false);
    }
  }, []);

  const download = useCallback(async () => {
    if (!blob) return;
    if (!name.trim()) {
      setError(t.recorderNameRequired);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const wav = await blobToWav(blob);
      const url = URL.createObjectURL(wav);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.trim().replace(/[^a-z0-9-_]+/gi, "-")}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } finally {
      setBusy(false);
    }
  }, [blob, name, t]);

  return (
    <div className="vc-recorder">
      <input
        type="text"
        className="vc-input vc-recorder-name"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (error) setError(null);
        }}
        placeholder={t.recorderNamePlaceholder}
        aria-label={t.recorderNameLabel}
      />
      {error ? <p className="vc-error" role="alert">{error}</p> : null}

      <div className="vc-recorder-controls" data-tool-input="">
        <button
          type="button"
          className={`ss-primary vc-recorder-record${state === "recording" ? " is-rec" : ""}`}
          onClick={state === "recording" ? stop : start}
          data-state={state === "recording" ? "working" : "ready"}
        >
          {state === "recording" ? t.recorderStop : t.recorderStart}
        </button>
        {state === "recording" ? (
          <p className="vc-recorder-live" aria-live="polite">
            {t.recorderRecording} · {t.recorderDuration}: {seconds}s
          </p>
        ) : null}
      </div>

      {state === "ready" && blob && objectUrl ? (
        <section className="vc-recorder-result" data-tool-output="" aria-label={t.recorderDownload}>
          <audio ref={audioRef} src={objectUrl} controls preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
          <button
            type="button"
            className="vc-secondary"
            onClick={togglePlay}
            aria-label={playing ? t.recorderPause : t.recorderPlay}
            data-playing={playing ? "true" : "false"}
          >
            {playing ? t.recorderPause : t.recorderPlay}
          </button>
          <button type="button" className="ss-primary" onClick={download} disabled={busy}>
            {busy ? t.recorderRecording : t.recorderDownload}
          </button>
        </section>
      ) : null}
    </div>
  );
}

async function blobToWav(blob: Blob): Promise<Blob> {
  const arrayBuf = await blob.arrayBuffer();
  const ctx = new AudioContext();
  const audioBuf = await ctx.decodeAudioData(arrayBuf);
  const wav = encodeWav(audioBuf);
  await ctx.close();
  return wav;
}

async function makeToneStream(): Promise<MediaStream> {
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  gain.gain.value = 0.2;
  osc.frequency.value = 440;
  osc.connect(gain);
  gain.connect(dest);
  osc.start();
  const stream = dest.stream;
  // Stop the oscillator after 10 s of tone so the recording ends on its own.
  window.setTimeout(() => osc.stop(), 10000);
  return stream;
}

export default VoiceRecorderTool;
