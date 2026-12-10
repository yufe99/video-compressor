// ISO-BMFF (MP4 / MOV) box walking helpers. Pure byte work, no DOM.

export function readU16(buf: Uint8Array, off: number): number {
  return (buf[off] << 8) | buf[off + 1];
}

export function readU32(buf: Uint8Array, off: number): number {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

export function readU64(buf: Uint8Array, off: number): number {
  const hi = readU32(buf, off) * 0x100000000;
  const lo = readU32(buf, off + 4) >>> 0;
  return hi + lo;
}

export function readI16(buf: Uint8Array, off: number): number {
  const v = readU16(buf, off);
  return v >= 0x8000 ? v - 0x10000 : v;
}

export type Box = {
  type: string;
  boxStart: number; // first byte of the box (its size field)
  start: number; // first payload byte
  end: number; // one past the last byte of the box
};

/**
 * Walk ISO-BMFF boxes between [from, to). Yields boxes whose payload is inside
 * the range. Boxes with size 0 run to the end of the range; size 1 is 64-bit.
 */
export function* walkBoxes(buf: Uint8Array, from: number, to: number): Generator<Box> {
  let p = from;
  while (p + 8 <= to) {
    let size = readU32(buf, p);
    const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    let header = 8;
    if (size === 1) {
      if (p + 16 > to) break;
      size = readU64(buf, p + 8);
      header = 16;
    } else if (size === 0) {
      size = to - p;
    }
    if (size < header || p + size > to) break;
    yield { type, boxStart: p, start: p + header, end: p + size };
    p += size;
  }
}

export function findBox(buf: Uint8Array, from: number, to: number, type: string): Box | null {
  for (const b of walkBoxes(buf, from, to)) {
    if (b.type === type) return b;
  }
  return null;
}

export function findChild(buf: Uint8Array, box: Box, type: string, from: number = box.start): Box | null {
  return findBox(buf, from, box.end, type);
}

export function fourcc(s: string): Uint8Array {
  return Uint8Array.from(s.padEnd(4, "\u0000").slice(0, 4).split("").map((c) => c.charCodeAt(0)));
}

// ---- writers (big-endian) ----

export type ByteSink = {
  u8(v: number): void;
  u16(v: number): void;
  u24(v: number): void;
  u32(v: number): void;
  i16(v: number): void;
  four(s: string): void;
  bytes(b: Uint8Array | number[]): void;
  take(): Uint8Array;
};

export function sink(): ByteSink {
  const parts: Uint8Array[] = [];
  let len = 0;
  const push = (b: Uint8Array) => {
    parts.push(b);
    len += b.length;
  };
  return {
    u8: (v) => push(new Uint8Array([v & 0xff])),
    u16: (v) => push(new Uint8Array([(v >>> 8) & 0xff, v & 0xff])),
    u24: (v) => push(new Uint8Array([(v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff])),
    u32: (v) => push(new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff])),
    i16: (v) => push(new Uint8Array([((v >>> 8) & 0xff), v & 0xff])),
    four: (s) => push(fourcc(s)),
    bytes: (b) => push(b instanceof Uint8Array ? b : Uint8Array.from(b)),
    take: () => {
      const out = new Uint8Array(len);
      let o = 0;
      for (const p of parts) {
        out.set(p, o);
        o += p.length;
      }
      return out;
    },
  };
}

/** Wrap a payload in a box: [size][type][payload]. */
export function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length + 8);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, payload.length + 8);
  out.set(fourcc(type), 4);
  out.set(payload, 8);
  return out;
}

/** Full box with a 32-bit version/flags field. */
export function fullbox(type: string, version: number, flags: number, payload: Uint8Array): Uint8Array {
  const head = new Uint8Array(12);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, payload.length + 12);
  head.set(fourcc(type), 4);
  head[8] = version;
  dv.setUint32(9, flags >>> 0);
  const out = new Uint8Array(head.length + payload.length);
  out.set(head, 0);
  out.set(payload, 12);
  return out;
}
