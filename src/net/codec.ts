/**
 * Packs a message that holds typed arrays (the game's ViewMessage) into one binary frame, and
 * back. Any typed array anywhere in the message is moved into the binary part, so new fields
 * added to ViewMessage later travel without changes here.
 *
 * Frame: [u32 JSON byte length][JSON][padding to 8][typed array bytes, each starting on 8].
 */
type TypedArray = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;

const CTORS: Record<string, new (buf: ArrayBuffer, offset: number, length: number) => TypedArray> = {
  Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};

interface Slot { $ta: string; o: number; n: number }

const enc = new TextEncoder();
const dec = new TextDecoder();
const pad8 = (n: number) => (n + 7) & ~7;

export function encodeFrame(msg: unknown): Uint8Array {
  const parts: TypedArray[] = [];
  const slots: Slot[] = [];
  let offset = 0;
  const json = JSON.stringify(msg, (_k, v) => {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const ta = v as TypedArray;
      const name = ta.constructor.name;
      if (!CTORS[name]) throw new Error(`can't send ${name}`);
      const slot: Slot = { $ta: name, o: offset, n: ta.length };
      parts.push(ta);
      slots.push(slot);
      offset += pad8(ta.byteLength);
      return slot;
    }
    return v;
  });
  const head = enc.encode(json);
  const base = pad8(4 + head.length);
  const out = new Uint8Array(base + offset);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    out.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), base + slots[i].o);
  }
  return out;
}

export function decodeFrame<T = unknown>(data: ArrayBuffer | Uint8Array): T {
  // Typed arrays need aligned memory, so work on a buffer of our own that starts at 0.
  const buf: ArrayBuffer = data instanceof Uint8Array
    ? (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength && data.buffer instanceof ArrayBuffer
      ? data.buffer
      : data.slice().buffer as ArrayBuffer)
    : data;
  const view = new DataView(buf);
  const len = view.getUint32(0, true);
  const base = pad8(4 + len);
  const json = dec.decode(new Uint8Array(buf, 4, len));
  return JSON.parse(json, (_k, v) => {
    if (v && typeof v === 'object' && typeof v.$ta === 'string' && typeof v.o === 'number' && typeof v.n === 'number') {
      const Ctor = CTORS[v.$ta];
      if (!Ctor) throw new Error(`unknown array type ${v.$ta}`);
      return new Ctor(buf, base + v.o, v.n);
    }
    return v;
  }) as T;
}
