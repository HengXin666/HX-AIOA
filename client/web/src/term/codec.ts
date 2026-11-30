// base64 与字节互转; 大块按段拼, 避免 String.fromCharCode 参数过多
const SLICE = 0x8000;
const enc = new TextEncoder();

export function bytesToB64(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i += SLICE) bin += String.fromCharCode(...b.subarray(i, i + SLICE));
  return btoa(bin);
}

export const textToB64 = (s: string): string => bytesToB64(enc.encode(s));
export const b64ToBytes = (s: string): Uint8Array => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

// 客户端侧去重: 收到从 seq 起的一块, 只保留 expected 之后的部分 (与 tools/probe-term-ring.mjs 的 takeNew 同义)
export function takeNew(expected: number, seq: number, len: number): { skip: number; gap: boolean } {
  if (seq > expected) return { skip: 0, gap: true };
  return { skip: Math.min(len, expected - seq), gap: false };
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];
export function fmtBytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) (v /= 1024), i++;
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${UNITS[i]}`;
}
