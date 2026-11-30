// 探针直连 WebSocket 的测试客户端: 设备密钥, 握手签名, 按条件等帧, hx 调用
// 给 tools/e2e-agent-xplat.mjs 与 tools/fixtures/record-acp.mjs 共用 (Node 22+ 自带 WebSocket)
import { createHash, webcrypto } from "node:crypto";

const ECDSA = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
export const WAIT_MS = 10_000;

/** 新设备: id 是公钥指纹 (同探针的算法) */
export async function device(name) {
  const keys = await webcrypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const pub = await webcrypto.subtle.exportKey("jwk", keys.publicKey);
  const id = createHash("sha256").update(JSON.stringify({ crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y })).digest("hex").slice(0, 16);
  return { id, name, pub, priv: keys.privateKey };
}

/** 配对 (不经 Hub, 直接调 agent.handle) */
export function pair(agent, dev, pid = dev.id) {
  agent.handle({ t: "ag_pair", pid, device: { id: dev.id, name: dev.name, pub: dev.pub } });
}

export class Client {
  constructor(url, dev, fg = true) {
    this.frames = [];
    this.waiters = [];
    this.n = 100;
    this.ws = new WebSocket(url);
    this.ws.onmessage = async (e) => {
      const data = JSON.parse(e.data);
      for (const f of Array.isArray(data) ? data : [data]) {
        if (f.t === "challenge" && dev) {
          const sig = await webcrypto.subtle.sign(SIGN, dev.priv, new TextEncoder().encode(f.nonce));
          this.ws.send(JSON.stringify({ t: "hello", device: dev.id, sig: Buffer.from(sig).toString("base64url"), fg }));
        }
        this.frames.push(f);
        this.waiters = this.waiters.filter((w) => !w(f));
      }
    };
    this.closed = new Promise((r) => (this.ws.onclose = r));
  }

  /** 等一帧满足条件 (含已收到的, 从 from 位置往后找) */
  wait(pred, from = 0, ms = WAIT_MS) {
    const hit = this.frames.slice(from).find(pred);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`等待超时 (${ms}ms)`)), ms);
      this.waiters.push((f) => (pred(f) ? (clearTimeout(t), resolve(f), true) : false));
    });
  }

  send(f) {
    this.ws.send(JSON.stringify(f));
  }

  async hx(m, p, ms = WAIT_MS) {
    const id = ++this.n;
    this.send({ t: "hx", id, m, p });
    const r = await this.wait((f) => f.t === "hx_res" && f.id === id, this.mark(), ms);
    if (!r.ok) throw new Error(r.err);
    return r.r;
  }

  mark() {
    return this.frames.length;
  }

  close() {
    this.ws.close();
    return this.closed;
  }
}
