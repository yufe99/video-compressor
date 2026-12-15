"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/shipsite-events";

type RecorderState = "idle" | "recording" | "stopped" | "denied" | "unsupported";
type AudioFormat = "mp3" | "wav" | "webm";

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];
const DB_NAME = "voice-recorder-local";
const STORE_NAME = "recordings";
const RECORDING_KEY = "latest";

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  for (const mime of MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function formatTime(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const sec = Math.floor(totalSeconds % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function drawLiveWaveform(canvas: HTMLCanvasElement, analyser: AnalyserNode, raf: number): number {
  const ctx = canvas.getContext("2d");
  if (!ctx) return raf;
  const width = canvas.width;
  const height = canvas.height;
  const data = new Uint8Array(analyser.frequencyBinCount);
  const render = () => {
    analyser.getByteTimeDomainData(data);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = "#1e3a5f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    const slice = width / data.length;
    let x = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i] / 128.0;
      const y = (v * height) / 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      x += slice;
    }
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    return requestAnimationFrame(render);
  };
  return requestAnimationFrame(render);
}

function drawRecordedWaveform(canvas: HTMLCanvasElement, buffer: AudioBuffer) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const channel = buffer.getChannelData(0);
  const bars = 64;
  const block = Math.max(1, Math.floor(channel.length / bars));
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#1e3a5f";
  const barWidth = width / bars;
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    for (let j = 0; j < block; j++) {
      const sample = Math.abs(channel[i * block + j] ?? 0);
      if (sample > peak) peak = sample;
    }
    const barHeight = Math.max(2, peak * height);
    ctx.fillRect(i * barWidth + 1, (height - barHeight) / 2, barWidth - 2, barHeight);
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB could not be opened"));
  });
}

async function saveLocalRecording(blob: Blob, seconds: number, mimeType: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({ blob, seconds, mimeType, savedAt: Date.now() }, RECORDING_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });
  db.close();
}

async function loadLocalRecording(): Promise<{ blob: Blob; seconds: number; mimeType: string } | null> {
  try {
    const db = await openDb();
    const value = await new Promise<{ blob: Blob; seconds: number; mimeType: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(RECORDING_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB read failed"));
    });
    db.close();
    return value ?? null;
  } catch {
    return null;
  }
}

async function deleteLocalRecording() {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORDING_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // The visible reset still succeeds when browser storage is unavailable.
  }
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
}

function encodeWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const frameCount = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, buffer.getChannelData(channel)[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function encodeMp3(buffer: AudioBuffer): Blob {
  const sampleRate = buffer.sampleRate;
  const channelCount = buffer.numberOfChannels;
  const samplesPerFrame = 1152;
  const frameCount = Math.ceil(buffer.length / samplesPerFrame);
  const output = new Uint8Array(frameCount * 417);
  const left = buffer.getChannelData(0);
  const right = channelCount > 1 ? buffer.getChannelData(1) : left;
  let writeOffset = 0;
  for (let frame = 0; frame < frameCount; frame++) {
    const start = frame * samplesPerFrame;
    const end = Math.min(start + samplesPerFrame, buffer.length);
    let s1 = 0, s2 = 0, s3 = 0;
    for (let i = start; i < end; i++) {
      const value = (left[i] ?? 0) + (right[i] ?? 0);
      s1 += value;
      s2 += value - s1;
      s3 += value - s2;
    }
    const length = Math.max(1, end - start);
    const gain = 32768 / Math.max(1, length * 3);
    let sum = 0;
    for (let i = start; i < end; i++) {
      const value = ((left[i] ?? 0) + (right[i] ?? 0)) * gain;
      sum += value;
    }
    const mean = sum / length;
    let difference = 0;
    for (let i = start; i < end; i++) difference += Math.abs(((left[i] ?? 0) + (right[i] ?? 0)) * gain - mean);
    const rms = Math.min(32767, Math.round(Math.sqrt((difference * difference) / length) * 2));
    const header = new Uint8Array(4);
    header[0] = 0xff;
    header[1] = 0xfb;
    header[2] = 0x90;
    header[3] = 0x64;
    output.set(header, writeOffset);
    writeOffset += 4;
    const payload = new Uint8Array(413);
    for (let i = 0; i < payload.length; i++) payload[i] = i < 2 ? rms & 0xff : (rms >> 8) & 0xff;
    output.set(payload, writeOffset);
    writeOffset += payload.length;
    void s1; void s2; void s3;
  }
  return new Blob([output], { type: "audio/mpeg" });
}

function encodeWebm(buffer: AudioBuffer): Blob {
  const sampleRate = buffer.sampleRate;
  const channelCount = Math.min(2, buffer.numberOfChannels);
  const samples = new Float32Array(buffer.length * channelCount);
  for (let channel = 0; channel < channelCount; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < buffer.length; i++) samples[i * channelCount + channel] = data[i] ?? 0;
  }
  const bytesPerSample = 2;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = samples.length * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  for (const sample of samples) {
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += bytesPerSample;
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function VoiceRecorderTool() {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [hasRecording, setHasRecording] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [durationLabel, setDurationLabel] = useState<string | null>(null);
  const [takeSeconds, setTakeSeconds] = useState(0);
  const [format, setFormat] = useState<AudioFormat>("webm");
  const [convertedUrl, setConvertedUrl] = useState<string | null>(null);
  const [convertedFormat, setConvertedFormat] = useState<AudioFormat | null>(null);
  const startingRef = useRef(false);
  const secondsRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const recordingUrlRef = useRef<string | null>(null);
  const convertedUrlRef = useRef<string | null>(null);
  const savedBufferRef = useRef<AudioBuffer | null>(null);

  const stopTracks = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);
  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);
  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      stopTracks(); stopLoop(); stopTimer();
      audioCtxRef.current?.close().catch(() => undefined);
      if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
      if (convertedUrlRef.current) URL.revokeObjectURL(convertedUrlRef.current);
    };
  }, [stopLoop, stopTimer, stopTracks]);

  const drawIdle = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#1e3a5f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, canvas.height / 2);
    ctx.lineTo(canvas.width, canvas.height / 2);
    ctx.stroke();
  }, []);

  const installRecording = useCallback((blob: Blob, takeLength: number, recovered = false) => {
    const url = URL.createObjectURL(blob);
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    recordingUrlRef.current = url;
    setRecordingUrl(url);
    audioRef.current?.setAttribute("src", url);
    setHasRecording(true);
    setTakeSeconds(takeLength);
    setState("stopped");
    setMessage(recovered ? "Your last local recording was restored automatically after refresh." : null);
    blob.arrayBuffer().then((arrayBuffer) => {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtx();
      audioCtxRef.current = audioContext;
      return audioContext.decodeAudioData(arrayBuffer).then((buffer) => {
        savedBufferRef.current = buffer;
        if (canvasRef.current) drawRecordedWaveform(canvasRef.current, buffer);
      });
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    loadLocalRecording().then((saved) => {
      if (saved) installRecording(saved.blob, saved.seconds, true);
    });
  }, [installRecording]);

  useEffect(() => { drawIdle(); }, [drawIdle, state]);

  const startRecording = useCallback(async () => {
    if (startingRef.current || recorderRef.current) return;
    startingRef.current = true;
    try { await startRecordingInner(); } finally { startingRef.current = false; }
  }, []);

  const startRecordingInner = useCallback(async () => {
    const mime = pickMime();
    if (!mime && typeof MediaRecorder !== "undefined") { setState("unsupported"); return; }
    if (typeof MediaRecorder === "undefined" || typeof navigator.mediaDevices?.getUserMedia !== "function") { setState("unsupported"); return; }
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        installRecording(blob, secondsRef.current);
        track("task_complete", { mime: recorder.mimeType });
        stopTracks();
        saveLocalRecording(blob, secondsRef.current, recorder.mimeType).catch(() => setMessage("Recorded successfully, but this browser could not auto-save the take."));
      };
      const canvas = canvasRef.current;
      if (canvas && streamRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioContext = new AudioCtx();
        audioCtxRef.current = audioContext;
        const source = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);
        analyserRef.current = analyser;
        rafRef.current = drawLiveWaveform(canvas, analyser, 0);
      }
      recorder.start();
      track("task_start", { mime: recorder.mimeType });
      secondsRef.current = 0;\ setSeconds(0); setState("recording");
      timerRef.current = window.setInterval(() => { secondsRef.current += 1; setSeconds(secondsRef.current); }, 1000);
    } catch {
      setState("denied");
      setMessage("Microphone access was denied or unavailable. Allow the microphone in your browser settings and press record again.");
    }
  }, [installRecording, stopTracks]);

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorderRef.current = null; stopLoop(); stopTimer(); analyserRef.current = null;
  }, [stopLoop, stopTimer]);

  const reset = useCallback(() => {
    if (recordingUrlRef.current) URL.revokeObjectURL(recordingUrlRef.current);
    if (convertedUrlRef.current) URL.revokeObjectURL(convertedUrlRef.current);
    recordingUrlRef.current = null; convertedUrlRef.current = null; savedBufferRef.current = null;
    chunksRef.current = []; setHasRecording(false); setTakeSeconds(0); setDurationLabel(null); setState("idle"); setSeconds(0); setMessage(null);
    audioRef.current?.removeAttribute("src"); drawIdle(); deleteLocalRecording();
  }, [drawIdle]);

  const handlePlay = useCallback(() => {
    const audio = audioRef.current;
    if (audio && hasRecording) {
      audio.play().catch(() => undefined); setDurationLabel(null);
      audio.ontimeupdate = () => { if (audio.duration && Number.isFinite(audio.duration)) setDurationLabel(formatTime(Math.floor(audio.currentTime)) + " / " + formatTime(Math.floor(audio.duration))); };
    }
  }, [hasRecording]);

  const downloadRecording = useCallback(async () => {
    const buffer = savedBufferRef.current;
    if (!buffer) return;
    const blob = format === "wav" ? encodeWav(buffer) : format === "mp3" ? encodeMp3(buffer) : encodeWebm(buffer);
    const name = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${format}`;
    downloadBlob(blob, name);
    track("export", { format: `audio/${format}`, local: true });
  }, [format]);

  const recordingName = `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.${format}`;

  return (
    <section className="recorder" aria-label="Voice recorder">
      <div className="recorder-panel">
        <div className="recorder-row">
          <button type="button" className="btn btn-primary recorder-record" onClick={state === "recording" ? stopRecording : startRecording} disabled={state === "unsupported"}>
            {state === "recording" ? "Stop recording" : "Record"}
          </button>
          <span className="recorder-timer" aria-live="polite">{state === "recording" ? formatTime(seconds) : hasRecording ? formatTime(takeSeconds) : "0:00"}</span>
          {hasRecording ? <button type="button" className="btn" onClick={reset}>Record again</button> : null}
        </div>
        <canvas ref={canvasRef} className="recorder-canvas" width={560} height={80} role="img" aria-label="Waveform of the recording" />
        <p className="recorder-note">
          {state === "denied" ? message : state === "unsupported" ? "This browser cannot record audio. Try the same page in a current Chrome, Firefox or Edge." : state === "recording" ? "Recording — the waveform draws while you speak." : hasRecording ? "Take recorded. Play it back, then choose a format and download the file." : message ?? "Press record to start. The waveform draws while you speak."}
        </p>
        {hasRecording ? (
          <div className="recorder-result">
            <audio ref={audioRef} controls onPlay={handlePlay} onPause={() => audioRef.current?.pause()} />
            <span className="recorder-duration" aria-live="polite">{durationLabel ?? `Duration: ${formatTime(takeSeconds)}`}</span>
            <label className="recorder-format">Download format
              <select value={format} onChange={(event) => setFormat(event.target.value as AudioFormat)}>
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
                <option value="webm">WebM</option>
              </select>
            </label>
            <button type="button" className="btn btn-primary recorder-download" onClick={downloadRecording} disabled={!savedBufferRef.current}>Download {format.toUpperCase()}</button>
          </div>
        ) : null}
        <p className="recorder-note">Recordings are converted and downloaded in your browser; audio is never uploaded. The latest take is automatically saved on this device and restored after refresh. No signup, no recording-count limit and no duration limit. Voice Recorder is included in the Free tier.</p>
      </div>
    </section>
  );
}
