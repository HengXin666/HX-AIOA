// 头像包 zip 解包 (#2123) 自测: node --import tsx client/web/src/core/zip-read.check.ts (不进应用包)
import { imageMime, readZip } from "./zip-read";

// 应用的 tsconfig 不带 node 类型: 按名字动态取 (同 gh-direct.check.ts)
const ZLIB = "node:zlib";
const { deflateRawSync } = (await import(ZLIB)) as { deflateRawSync: (b: Uint8Array) => Uint8Array };

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 按 zip 格式手拼: 每个条目 local 头 + 数据, 末尾中央目录 + EOCD
type Entry = { name: string; data: Uint8Array; method?: 0 | 8; flags?: number };
function zip(entries: Entry[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const cen: Uint8Array[] = [];
  let off = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const method = e.method ?? 0;
    const body = method === 8 ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true);
    loc.setUint16(6, (e.flags ?? 0) | 0x800, true);
    loc.setUint16(8, method, true);
    loc.setUint32(18, body.length, true);
    loc.setUint32(22, e.data.length, true);
    loc.setUint16(26, name.length, true);
    parts.push(new Uint8Array(loc.buffer), name, body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(8, (e.flags ?? 0) | 0x800, true);
    c.setUint16(10, method, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, e.data.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, off, true);
    cen.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + body.length;
  }
  const cenSize = cen.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, off, true);
  const all = [...parts, ...cen, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const p of all) (out.set(p, at), (at += p.length));
  return out;
}

const bytes = (s: string) => new TextEncoder().encode(s);
const PNG = bytes("\x89PNG fake image bytes ".repeat(20));
const z = zip([
  { name: "猫猫/", data: new Uint8Array() },
  { name: "猫猫/橘猫.png", data: PNG },
  { name: "猫猫/灰猫.webp", data: bytes("webp-bytes ".repeat(30)), method: 8 },
  { name: "猫猫/说明.txt", data: bytes("readme") },
  { name: "__MACOSX/猫猫/._橘猫.png", data: PNG },
  { name: "猫猫/.DS_Store", data: bytes("x") },
  { name: "猫猫/加密.jpg", data: PNG, flags: 1 },
]);

const r = await readZip(z);
ok(r.images.map((x) => x.name).join() === "橘猫.png,灰猫.webp", "只留图片, 目录, 文本, __MACOSX 与隐藏文件跳过, 中文名按 UTF-8");
ok(r.images[0]!.mime === "image/png" && r.images[1]!.mime === "image/webp", "按扩展名给类型");
ok(new TextDecoder().decode(r.images[0]!.data) === new TextDecoder().decode(PNG), "存储的条目原样取出");
ok(new TextDecoder().decode(r.images[1]!.data) === "webp-bytes ".repeat(30), "deflate 的条目用 DecompressionStream 解开");
ok(r.skipped.join() === "猫猫/加密.jpg", "加密的图跳过并记下");
ok((await readZip(z, undefined, 1)).images.length === 1, "超过上限的跳过");
let threw = "";
await readZip(bytes("not a zip at all, nothing to see here")).catch((e: Error) => (threw = e.message));
ok(threw === "不是 zip 文件", "不是 zip 报错");
ok(imageMime("A.JPG") === "image/jpeg" && imageMime("a.svg") === null, "SVG 不收 (服务端也不收)");

console.log(`zip-read: ${n} 项通过`);
