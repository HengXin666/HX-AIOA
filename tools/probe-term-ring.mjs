// 终端输出环形缓冲 (#126): 按字节序号记, 只留最近 cap 字节; 接回时从客户端给的序号补发。
// 纯逻辑, 不依赖 node 模块, 单测在 server/test/probe-term-ring.test.ts。
export class Ring {
  constructor(cap) {
    this.cap = cap;
    this.buf = new Uint8Array(cap);
    // end: 已写入的总字节数 (下一个字节的序号); base: 缓冲里最早那个字节的序号
    this.end = 0;
  }

  get base() {
    return Math.max(0, this.end - this.cap);
  }

  push(chunk) {
    let src = chunk;
    if (src.length > this.cap) {
      this.end += src.length - this.cap;
      src = src.subarray(src.length - this.cap);
    }
    const at = this.end % this.cap;
    const first = Math.min(src.length, this.cap - at);
    this.buf.set(src.subarray(0, first), at);
    if (first < src.length) this.buf.set(src.subarray(first), 0);
    this.end += src.length;
  }

  // 返回 [from, end) 的字节; from 早于缓冲时从 base 起并标 trunc, 晚于 end (客户端记错) 时从 end 起
  since(from) {
    const start = Math.min(Math.max(from, this.base), this.end);
    const n = this.end - start;
    const out = new Uint8Array(n);
    const at = start % this.cap;
    const first = Math.min(n, this.cap - at);
    out.set(this.buf.subarray(at, at + first), 0);
    if (first < n) out.set(this.buf.subarray(0, n - first), first);
    return { from: start, data: out, trunc: from < start };
  }
}

// 客户端侧的去重: 收到 seq 起的一块, 只保留 expected 之后的部分; 有缺口返回 gap
export function takeNew(expected, seq, len) {
  if (seq > expected) return { skip: 0, gap: true };
  const skip = Math.min(len, expected - seq);
  return { skip, gap: false };
}
