import { parseFlow, type Flow } from "../shared/schema.js";

/** Maximum decoded byte length accepted from a shared URL hash or imported JSON file. */
export const MAX_SHARED_FLOW_BYTES = 128 * 1024;

const HASH_PREFIX = "#flow=";

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): Uint8Array {
  const padded = encoded.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((encoded.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readStreamBounded(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Shared flow exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const writePromise = writer.write(copy).then(() => writer.close());
    const [compressed] = await Promise.all([readStreamBounded(cs.readable, MAX_SHARED_FLOW_BYTES), writePromise]);
    return compressed;
  } catch {
    return null;
  }
}

async function inflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream is unavailable in this runtime");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = writer.write(copy).then(() => writer.close());
  const [decompressed] = await Promise.all([readStreamBounded(ds.readable, MAX_SHARED_FLOW_BYTES), writePromise]);
  return decompressed;
}

function compactFlowJson(flow: Flow): string {
  const clone = structuredClone(flow);
  if (clone.meta) {
    delete clone.meta.updatedAt;
  }
  return JSON.stringify(clone);
}

/**
 * Synchronously encode a Flow into an uncompressed URL hash (`#flow=v1.<b64url>`).
 */
export function encodeFlowHashSync(flow: Flow): string {
  const bytes = new TextEncoder().encode(compactFlowJson(flow));
  if (bytes.byteLength > MAX_SHARED_FLOW_BYTES) {
    throw new Error(`Flow is too large to share in a URL (${bytes.byteLength} bytes > ${MAX_SHARED_FLOW_BYTES})`);
  }
  return `${HASH_PREFIX}v1.${toBase64Url(bytes)}`;
}

/**
 * Encode a Flow into a compact URL hash. Uses raw DEFLATE (`#flow=z1.<b64url>`)
 * whenever `CompressionStream` shrinks the payload, falling back to `#flow=v1.<b64url>`.
 */
export async function encodeFlowHash(flow: Flow): Promise<string> {
  const bytes = new TextEncoder().encode(compactFlowJson(flow));
  if (bytes.byteLength > MAX_SHARED_FLOW_BYTES) {
    throw new Error(`Flow is too large to share in a URL (${bytes.byteLength} bytes > ${MAX_SHARED_FLOW_BYTES})`);
  }
  const compressed = await deflateRaw(bytes);
  if (compressed && compressed.byteLength < bytes.byteLength) {
    return `${HASH_PREFIX}z1.${toBase64Url(compressed)}`;
  }
  return `${HASH_PREFIX}v1.${toBase64Url(bytes)}`;
}

function extractPayload(hashOrUrl: string): string | null {
  const idx = hashOrUrl.indexOf("#");
  const hash = idx >= 0 ? hashOrUrl.slice(idx) : hashOrUrl;
  const cleaned = hash.startsWith("#") ? hash.slice(1) : hash;
  for (const part of cleaned.split("&")) {
    if (part.startsWith("flow=")) {
      return decodeURIComponent(part.slice("flow=".length)).trim() || null;
    }
  }
  return null;
}

/**
 * Decode and schema-validate a Flow from a `#flow=...` hash or full URL.
 * Returns `null` if no flow parameter is present or if the payload is invalid/oversized.
 */
export async function decodeFlowHash(hashOrUrl: string): Promise<Flow | null> {
  const payload = extractPayload(hashOrUrl);
  if (!payload) return null;
  try {
    let bytes: Uint8Array;
    if (payload.startsWith("z1.")) {
      const compressed = fromBase64Url(payload.slice(3));
      if (compressed.byteLength > MAX_SHARED_FLOW_BYTES) return null;
      bytes = await inflateRaw(compressed);
    } else if (payload.startsWith("v1.")) {
      bytes = fromBase64Url(payload.slice(3));
    } else {
      return null;
    }
    if (bytes.byteLength > MAX_SHARED_FLOW_BYTES) return null;
    const text = new TextDecoder().decode(bytes);
    return parseFlow(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Format a Flow as pretty `.zhann.json` text for download/export. */
export function exportFlowJson(flow: Flow): string {
  return JSON.stringify(parseFlow(flow), null, 2) + "\n";
}

/** Parse and schema-validate imported `.zhann.json` text. */
export function importFlowJson(raw: string): Flow {
  if (new TextEncoder().encode(raw).byteLength > MAX_SHARED_FLOW_BYTES * 2) {
    throw new Error(`Imported flow exceeds ${MAX_SHARED_FLOW_BYTES * 2} byte limit`);
  }
  const parsed: unknown = JSON.parse(raw);
  return parseFlow(parsed);
}
