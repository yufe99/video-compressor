// ISO-BMFF (MP4) reading and writing for the compression engine.
// Reads one video track (H.264) and one audio track (AAC) out of an MP4 into
// samples with timestamps; writes re-encoded chunks back into a playable MP4.

export type VideoSample = { data: Uint8Array; pts: number; keyframe: boolean };
export type AudioSample = { data: Uint8Array; pts: number };
export type VideoTrack = {
  kind: "video";
  codec: "avc1";
  width: number;
  height: number;
  timescale: number;
  fps: number;
  samples: VideoSample[];
};
export type AudioTrack = {
  kind: "audio";
  codec: "mp4a";
  sampleRate: number;
  channels: number;
  timescale: number;
  samples: AudioSample[];
};
export type Demuxed = { video: VideoTrack | null; audio: AudioTrack | null; duration: number };

export type MuxVideoChunk = { data: Uint8Array; pts: number; keyframe: boolean };
export type MuxAudioChunk = { data: Uint8Array; pts: number };
export type MuxTracks = {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  video: { codec: "avc1" | "vp09"; description: Uint8Array; width: number; height: number; chunks: MuxVideoChunk[] };
  audio?: { description: Uint8Array; sampleRate: number; channels: number; chunks: MuxAudioChunk[] };
};

const HZ: Record<number, number> = {
  0: 96000, 1: 44100, 2: 48000, 3: 32000, 4: 24000, 5: 22050, 6: 16000, 7: 11025,
};

// ---------- boxes ----------

function fourcc(tag: string): Uint8Array {
  return Uint8Array.from(tag.split("").map((c) => c.charCodeAt(0)));
}

function box(tag: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, 8 + payload.length);
  out.set(fourcc(tag), 4);
  out.set(payload, 8);
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n);
  return b;
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}

type Box = { type: string; start: number; size: number };

function* walkBoxes(buf: Uint8Array, from: number, to: number): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    const size = new DataView(buf.buffer, buf.byteOffset + p).getUint32(0);
    const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    if (size === 1) {
      const big = new DataView(buf.buffer, buf.byteOffset + p).getBigUint64(8);
      const real = Number(big);
      yield { type, start: p + 16, size: real - 16 };
      p += real;
      continue;
    }
    if (size === 0) {
      yield { type, start: p + 8, size: to - (p + 8) };
      return;
    }
    yield { type, start: p + 8, size: size - 8 };
    p += size;
  }
}

function findBox(buf: Uint8Array, from: number, to: number, tag: string): Box | null {
  for (const b of walkBoxes(buf, from, to)) {
    if (b.type === tag) return b;
  }
  return null;
}

function findChild(buf: Uint8Array, from: number, to: number, tag: string): Box | null {
  for (const b of walkBoxes(buf, from, from + (to - from))) {
    if (b.type === tag) return b;
  }
  return null;
}

function findAll(buf: Uint8Array, from: number, to: number, tag: string): Box[] {
  return [...walkBoxes(buf, from, to)].filter((b) => b.type === tag);
}

// ---------- demux ----------

export function demuxMp4(bytes: Uint8Array): Demuxed | null {
  const moov = findBox(bytes, 0, bytes.length, "moov");
  if (!moov) return null;
  let movieTimescale = 1000;
  let movieDuration = 0;
  const mvhd = findChild(bytes, moov.start, moov.start + moov.size, "mvhd");
  if (mvhd) {
    const v = bytes[mvhd.start];
    if (v === 0) {
      movieTimescale = new DataView(bytes.buffer, bytes.byteOffset + mvhd.start + 12).getUint32(0);
      movieDuration = new DataView(bytes.buffer, bytes.byteOffset + mvhd.start + 16).getUint32(0);
    } else if (v === 1) {
      movieTimescale = new DataView(bytes.buffer, bytes.byteOffset + mvhd.start + 20).getUint32(0);
      movieDuration = Number(new DataView(bytes.buffer, bytes.byteOffset + mvhd.start + 24).getBigUint64(0));
    }
  }
  const duration = movieTimescale ? movieDuration / movieTimescale : 0;

  let video: VideoTrack | null = null;
  let audio: AudioTrack | null = null;

  for (const trak of findAll(bytes, moov.start, moov.start + moov.size, "trak")) {
    const mdia = findChild(bytes, trak.start, trak.start + trak.size, "mdia");
    if (!mdia) continue;
    const mdhd = findChild(bytes, mdia.start, mdia.start + mdia.size, "mdhd");
    const hdlr = findChild(bytes, mdia.start, mdia.start + mdia.size, "hdlr");
    if (!mdhd || !hdlr) continue;
    const handler = String.fromCharCode(
      bytes[hdlr.start + 8],
      bytes[hdlr.start + 9],
      bytes[hdlr.start + 10],
      bytes[hdlr.start + 11],
    );
    const mdhdVersion = bytes[mdhd.start];
    let timescale: number;
    let trackDuration: number;
    if (mdhdVersion === 0) {
      timescale = new DataView(bytes.buffer, bytes.byteOffset + mdhd.start + 12).getUint32(0);
      trackDuration = new DataView(bytes.buffer, bytes.byteOffset + mdhd.start + 16).getUint32(0);
    } else {
      timescale = new DataView(bytes.buffer, bytes.byteOffset + mdhd.start + 20).getUint32(0);
      trackDuration = Number(new DataView(bytes.buffer, bytes.byteOffset + mdhd.start + 24).getBigUint64(0));
    }
    const minf = findChild(bytes, mdia.start, mdia.start + mdia.size, "minf");
    if (!minf) continue;
    const stbl = findChild(bytes, minf.start, minf.start + minf.size, "stbl");
    if (!stbl) continue;

    if (handler === "vide") {
      const stsd = findChild(bytes, stbl.start, stbl.start + stbl.size, "stsd");
      if (!stsd || !video) continue;
      const entry = bytes.subarray(stsd.start + 8, stsd.start + stsd.size);
      if (entry.length < 8 + 78 || fourcc("avc1").some((_, i) => entry[i] !== entry[i])) continue;
      const isAvc = String.fromCharCode(entry[4], entry[5], entry[6], entry[7]) === "avc1";
      if (!isAvc) continue;
      const width = new DataView(entry.buffer, entry.byteOffset + 8 + 6 + 2 + 2 + 2 + 12).getUint16(0);
      const height = new DataView(entry.buffer, entry.byteOffset + 8 + 6 + 2 + 2 + 2 + 12 + 2).getUint16(0);
      const avcc = findBox(entry, 8 + 78, entry.length, "avcC");
      if (!avcc) continue;
      const description = bytes.subarray(
        avcc.start + trak.start * 0 + moov.start * 0 + 0,
        avcc.start + avcc.size,
      ).slice();
      // avcC box lives inside the subarray `entry`; slice relative to it.
      const avcCBox = findBox(entry, 8 + 78, entry.length, "avcC");
      const descriptionBytes = avcCBox ? entry.slice(avcCBox.start, avcCBox.start + avcCBox.size) : new Uint8Array();
      const samples = extractSamples(bytes, stbl, timescale, descriptionBytes);
      if (!samples.length) continue;
      const fps = medianFps(samples, timescale);
      video = { kind: "video", codec: "avc1", width, height, timescale, fps, samples };
    } else if (handler === "soun") {
      const stsd = findChild(bytes, stbl.start, stbl.start + stbl.size, "stsd");
      if (!stsd || audio) continue;
      const entry = bytes.subarray(stsd.start + 8, stsd.start + stsd.size);
      if (String.fromCharCode(entry[4], entry[5], entry[6], entry[7]) !== "mp4a") continue;
      const sampleRate = new DataView(entry.buffer, entry.byteOffset + 8 + 6 + 2 + 2 + 2 + 2).getUint32(0) / 65536;
      const channels = new DataView(entry.buffer, entry.byteOffset + 8 + 6 + 2).getUint16(0);
      const esdsBox = findBox(entry, 8 + 28, entry.length, "esds");
      if (!esdsBox) continue;
      const esds = entry.slice(esdsBox.start, esdsBox.start + esdsBox.size);
      const asc = parseEsdsAsc(esds);
      if (!asc) continue;
      const samples = extractSamples(bytes, stbl, timescale, asc);
      if (!samples.length) continue;
      audio = { kind: "audio", codec: "mp4a", sampleRate: Math.round(sampleRate), channels, timescale, samples };
    }
  }

  if (!video) return null;
  return { video, audio, duration };
}

function medianFps(samples: { pts: number }[], timescale: number): number {
  if (samples.length < 2) return 30;
  const deltas: number[] = [];
  for (let i = 1; i < samples.length; i++) deltas.push(samples[i].pts - samples[i - 1].pts);
  deltas.sort((a, b) => a - b);
  const med = deltas[Math.floor(deltas.length / 2)] || 1 / 30;
  return timescale / med;
}

function extractSamples(bytes: Uint8Array, stblBox: Box, timescale: number, description: Uint8Array): { data: Uint8Array; pts: number; keyframe: boolean }[] {
  const stts = findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "stts");
  const stsc = findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "stsc");
  const stsz = findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "stsz");
  const stco = findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "stco") ?? findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "co64");
  const stss = findChild(bytes, stblBox.start, stblBox.start + stblBox.size, "stss");
  if (!stts || !stsc || !stsz || !stco) return [];

  // stts: (count, delta) pairs
  const deltas: number[] = [];
  {
    const view = new DataView(bytes.buffer, bytes.byteOffset + stts.start + 4, stts.size - 4);
    const count = view.getUint32(0);
    for (let i = 0; i < count; i++) deltas.push(view.getUint32(4 + i * 8));
  }
  // stsz: uniform size or per-sample sizes
  const sizes: number[] = [];
  {
    const view = new DataView(bytes.buffer, bytes.byteOffset + stsz.start + 4, stsz.size - 4);
    const uniform = view.getUint32(0);
    if (uniform > 0) {
      const n = Math.floor((stsz.size - 8) / 4);
      for (let i = 0; i < n; i++) sizes.push(uniform);
    } else {
      const count = view.getUint32(4);
      for (let i = 0; i < count; i++) sizes.push(view.getUint32(8 + i * 4));
    }
  }
  // stsc: (first_chunk, samples_per_chunk, sd_index)
  const stscEntries: { first: number; per: number }[] = [];
  {
    const view = new DataView(bytes.buffer, bytes.byteOffset + stsc.start + 4, stsc.size - 4);
    const count = view.getUint32(0);
    for (let i = 0; i < count; i++) {
      stscEntries.push({ first: view.getUint32(4 + i * 12), per: view.getUint32(8 + i * 12) });
    }
  }
  // chunk offsets
  const is64 = stco.type === "co64";
  const offsets: number[] = [];
  {
    const view = new DataView(bytes.buffer, bytes.byteOffset + stco.start + 4, stco.size - 4);
    const count = view.getUint32(0);
    for (let i = 0; i < count; i++) offsets.push(is64 ? Number(view.getBigUint64(4 + i * 8)) : view.getUint32(4 + i * 4));
  }
  // sync samples (1-based)
  const sync = new Set<number>();
  if (stss) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + stss.start + 4, stss.size - 4);
    const count = view.getUint32(0);
    for (let i = 0; i < count; i++) sync.add(view.getUint32(4 + i * 4));
  }

  const out: { data: Uint8Array; pts: number; keyframe: boolean }[] = [];
  let sizeIdx = 0;
  let ptsAcc = 0;
  let deltaIdx = 0;
  let deltaLeft = deltas[0] ?? 0;
  let chunkIdx = 0;
  let consumed = 0;
  const perFor = (chunk: number) => {
    let per = sizes.length;
    for (const e of stscEntries) if (e.first - 1 <= chunk) per = e.per;
    return per;
  };
  for (let s = 0; s < sizes.length; s++) {
    const per = perFor(chunkIdx);
    if (s > 0 && s % per === 0) chunkIdx++;
    const size = sizes[s];
    const offset = offsets[Math.min(chunkIdx, offsets.length - 1)];
    out.push({
      data: bytes.slice(offset + consumed, offset + consumed + size),
      pts: ptsAcc / timescale,
      keyframe: sync.has(s + 1) || sync.size === 0,
    });
    consumed += size;
    ptsAcc += deltaLeft;
    deltaLeft = deltas[++deltaIdx] ?? deltaLeft;
  }
  return out;
}

function parseEsdsAsc(esds: Uint8Array): Uint8Array | null {
  // ES_Descriptor(0x03) > DecoderConfigDescriptor(0x04) > DecoderSpecificInfo(0x05)
  let p = 0;
  const tag = esds[p];
  if (tag !== 0x03) return null;
  const lenSize = (n: number) => (n < 128 ? 1 : n < 16384 ? 2 : 3);
  const readLen = (start: number) => {
    let size = 0;
    let i = start;
    for (let b = 0; b < lenSize(0); b++) {
      size = size * 256 + esds[i + b];
    }
    return { size, headerLen: lenSize(size) + 1 };
  };
  const outer = readLen(1);
  p = 1 + outer.headerLen + 4; // skip ES_ID(2) + flags(1)
  while (p < esds.length) {
    const t = esds[p];
    const inner = readLen(p + 1);
    const payloadStart = p + 1 + inner.headerLen;
    if (t === 0x05) {
      return esds.slice(payloadStart + 1, payloadStart + 1 + inner.size);
    }
    if (t === 0x04 || t === 0x06) {
      // 0x04: objectType(1) streamType(1) buffer(3) max(4) avg(4) then children
      const childStart = payloadStart + 12;
      if (t === 0x04) {
        p = childStart;
        continue;
      }
      p = payloadStart + inner.size;
      continue;
    }
    p = payloadStart + inner.size;
  }
  return null;
}

// ---------- mux ----------

function esdsBox(asc: Uint8Array): Uint8Array {
  const dsi = concat([u8(0x05), u16(asc.length), asc]);
  const dcdPayload = concat([u8(0x40), u8(0x15), u24(0), u32(0), u32(0), dsi]);
  const dcd = concat([u8(0x04), u16(dcdPayload.length), dcdPayload]);
  const sl = concat([u8(0x06), u8(2), u8(0x02), u8(0x00)]);
  const esPayload = concat([u8(0x03), u16(4 + dcd.length + sl.length), u16(0), u8(0), dcd, sl]);
  return box("esds", esPayload);
}

function u8(n: number): Uint8Array {
  return new Uint8Array([n]);
}

function u24(n: number): Uint8Array {
  return new Uint8Array([(n >> 16) & 255, (n >> 8) & 255, n & 255]);
}

function avc1Entry(width: number, height: number, description: Uint8Array): Uint8Array {
  const pre = concat([
    new Uint8Array(6),
    u16(1),
    u16(0),
    u16(0),
    new Uint8Array(12),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x0018),
    u16(0xffff),
  ]);
  return concat([fourcc("avc1"), pre, box("avcC", description)]);
}

function vp09Entry(width: number, height: number): Uint8Array {
  const pre = concat([
    new Uint8Array(6),
    u16(1),
    u16(0),
    u16(0),
    new Uint8Array(12),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x0018),
    u16(0xffff),
  ]);
  const vpcC = concat([u8(1), u8(0), u8(0x1b), u8(0x08), u8(0), u8(0), u8(1), u8(1), u8(1), u8(1), u8(0), u8(0), u8(0)]);
  return concat([fourcc("vp09"), pre, box("vpcC", vpcC)]);
}

function stblFromChunks(videoChunks: MuxVideoChunk[], audioChunks: MuxAudioChunk[] | undefined, video: MuxTracks["video"], audio: MuxTracks["audio"] | undefined, videoOffset: number, audioOffset: number): { videoStbl: Uint8Array; audioStbl: Uint8Array | null } {
  const timescale = 1000;
  const videoDeltas: number[] = [];
  let prev = 0;
  for (const c of videoChunks) {
    videoDeltas.push(Math.max(1, Math.round((c.pts - prev) * timescale)));
    prev = c.pts;
  }
  const sttsEntries: number[] = [];
  {
    let i = 0;
    while (i < videoDeltas.length) {
      let j = i;
      while (j < videoDeltas.length && videoDeltas[j] === videoDeltas[i]) j++;
      sttsEntries.push(j - i, videoDeltas[i]);
      i = j;
    }
  }
  const sizes = videoChunks.map((c) => c.data.length);
  const keyframes: number[] = [];
  video.chunks.forEach((c, i) => {
    if (c.keyframe) keyframes.push(i + 1);
  });
  const videoStbl = concat([
    box("stsd", concat([u32(1), video.codec === "avc1" ? avc1Entry(video.width, video.height, video.description) : vp09Entry(video.width, video.height)])),
    box("stts", concat([u32(sttsEntries.length / 2), ...sttsEntries.flatMap((n) => [u32(n)])])),
    box("stsc", concat([u32(1), u32(1), u32(sizes.length), u32(1)])),
    box("stsz", concat([u32(0), u32(sizes.length), ...sizes.flatMap((n) => u32(n))])),
    box("stco", concat([u32(1), u32(videoOffset)])),
    ...(keyframes.length < sizes.length ? [box("stss", concat([u32(keyframes.length), ...keyframes.flatMap((n) => u32(n))]))] : []),
  ]);

  let audioStbl: Uint8Array | null = null;
  if (audioChunks && audio) {
    const aTimescale = audio.sampleRate;
    const aDeltas: number[] = [];
    let aPrev = 0;
    for (const c of audioChunks) {
      aDeltas.push(Math.max(1, Math.round((c.pts - aPrev) * aTimescale)));
      aPrev = c.pts;
    }
    const aEntries: number[] = [];
    {
      let i = 0;
      while (i < aDeltas.length) {
        let j = i;
        while (j < aDeltas.length && aDeltas[j] === aDeltas[i]) j++;
        aEntries.push(j - i, aDeltas[i]);
        i = j;
      }
    }
    const aSizes = audioChunks.map((c) => c.data.length);
    const aEntry = concat([
      fourcc("mp4a"),
      new Uint8Array(6),
      u16(audio.channels),
      u16(16),
      u16(0),
      u16(0),
      u32(Math.round(audio.sampleRate) * 65536),
      esdsBox(audio.description),
    ]);
    audioStbl = concat([
      box("stsd", concat([u32(1), aEntry])),
      box("stts", concat([u32(aEntries.length / 2), ...aEntries.flatMap((n) => [u32(n)])])),
      box("stsc", concat([u32(1), u32(1), u32(aSizes.length), u32(1)])),
      box("stsz", concat([u32(0), u32(aSizes.length), ...aSizes.flatMap((n) => [u32(n)])])),
      box("stco", concat([u32(1), u32(audioOffset)])),
    ]);
  }
  return { videoStbl, audioStbl };
}

function trakBox(videoStbl: Uint8Array, width: number, height: number): Uint8Array {
  const tkhd = concat([
    u8(0), u8(0), u8(0), u8(0),
    u32(0), u32(0),
    u32(1), u32(0),
    u32(0), u32(0),
    new Uint8Array(8),
    u16(0), u16(0), u16(0), u16(0),
    new Uint8Array(36),
    u32(Math.round(width * 65536)), u32(Math.round(height * 65536)),
  ]);
  const mdhd = concat([u8(0), u8(0), u8(0), u8(0), u32(1000), u32(0)]);
  const hdlr = concat([new Uint8Array(4 + 12), fourcc("vide"), new Uint8Array(18)]);
  const vmhd = concat([u8(0), u8(0), u8(0), u8(0), u16(0), u16(0)]);
  const url = box("url ", u32(1));
  const dref = box("dref", concat([u32(0), u32(1), url]));
  const dinf = box("dinf", dref);
  return concat([
    box("trak", concat([tkhd, box("mdia", concat([mdhd, hdlr, box("minf", concat([vmhd, dinf, videoStbl]))]))])),
  ]);
}

function audioTrakBox(audioStbl: Uint8Array, sampleRate: number, channels: number): Uint8Array {
  const tkhd = concat([
    u8(0), u8(0), u8(0), u8(0),
    u32(0), u32(0),
    u32(2), u32(0),
    u32(0), u32(0),
    new Uint8Array(8),
    u16(0), u16(0), u16(0), u16(0),
    new Uint8Array(36),
    u32(0), u32(0),
  ]);
  const mdhd = concat([u8(0), u8(0), u8(0), u8(0), u32(sampleRate), u32(0)]);
  const hdlr = concat([new Uint8Array(4 + 12), fourcc("soun"), new Uint8Array(18)]);
  const smhd = concat([u8(0), u8(0), u8(0), u8(0), u16(0), u16(0)]);
  const url = box("url ", u32(1));
  const dref = box("dref", concat([u32(0), u32(1), url]));
  const dinf = box("dinf", dref);
  return concat([
    box("trak", concat([tkhd, box("mdia", concat([mdhd, hdlr, box("minf", concat([smhd, dinf, audioStbl]))]))])),
  ]);
}

export function muxMp4(t: MuxTracks): Uint8Array {
  const videoData = concat(t.video.chunks.map((c) => c.data));
  let audioData = new Uint8Array(0);
  if (t.audio) audioData = concat(t.audio.chunks.map((c) => c.data));
  const mdatPayload = concat([videoData, audioData]);
  const videoOffset = 0;
  const audioOffset = t.audio ? videoData.length : 0;

  const { videoStbl, audioStbl } = stblFromChunks(t.video.chunks, t.audio ? t.audio.chunks : undefined, t.video, t.audio, videoOffset, audioOffset);
  const movieDuration = Math.round(t.durationSec * 1000);
  const mvhd = concat([
    u8(0), u8(0), u8(0), u8(0),
    u32(0), u32(0),
    u32(1000), u32(movieDuration),
    u32(0x00010000), u16(0x0100), u16(0), new Uint8Array(8),
    u32(0x00010000), u32(0x00010000), u32(0x00010000),
    u32(0x00010000), u32(0), u32(0), u32(0), u32(0), u32(0), u32(0),
  ]);
  const moov = concat([mvhd, trakBox(videoStbl, t.width, t.height)]);
  const fullMoov = audioStbl ? concat([moov, audioTrakBox(audioStbl, t.audio!.sampleRate, t.audio!.channels)]) : moov;
  const ftyp = concat([fourcc("ftyp"), u32(0x200), fourcc("isom"), fourcc("iso2"), fourcc("mp41")]);
  return concat([ftyp, box("moov", fullMoov), box("mdat", mdatPayload)]);
}
