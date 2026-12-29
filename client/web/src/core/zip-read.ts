// 导入头像包的 zip (#2123): 在浏览器里解包, 不上传原 zip。只读中央目录列出的文件, 支持存储 (0) 与 deflate (8, 用浏览器自带的 DecompressionStream);
// 只留图片 (png / jpg / webp / gif), 跳过目录, __MACOSX 与点开头的隐藏文件; 加密, zip64 与别的压缩方式的条目跳过并记在 skipped。

export type ZipImage = { name: string; mime: string; data: Uint8Array };
export type ZipRead = { images: ZipImage[]; skipped: string[] };
export type Inflate = (raw: Uint8Array) => Promise<Uint8Array>;

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;
const EOCD_MIN = 22;
const EOCD_SCAN = EOCD_MIN + 0xffff;
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
/** 一个 zip 最多取几张 (协议 AVATAR_PACK_ITEMS_MAX 是 200, 多的跳过) */
export const ZIP_IMAGES_MAX = 200;

/** 浏览器 (与 node 18+) 自带的 deflate-raw 解压。 */
export const inflateRaw: Inflate = async (raw) => {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

export const imageMime = (name: string): string | null => MIME[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? null;

const hidden = (name: string) => name.split("/").some((seg) => seg.startsWith(".") || seg === "__MACOSX");

export async function readZip(buf: ArrayBuffer | Uint8Array, inflate: Inflate = inflateRaw, max = ZIP_IMAGES_MAX): Promise<ZipRead> {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let end = -1;
  for (let i = u8.length - EOCD_MIN; i >= Math.max(0, u8.length - EOCD_SCAN); i--) {
    if (dv.getUint32(i, true) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("不是 zip 文件");
  const count = dv.getUint16(end + 10, true);
  let at = dv.getUint32(end + 16, true);
  if (at === 0xffffffff) throw new Error("不支持 zip64, 换成普通 zip 再试");
  const dec = new TextDecoder();
  const images: ZipImage[] = [];
  const skipped: string[] = [];
  for (let k = 0; k < count; k++) {
    if (at + 46 > u8.length || dv.getUint32(at, true) !== CEN) throw new Error("zip 目录坏了");
    const flags = dv.getUint16(at + 8, true);
    const method = dv.getUint16(at + 10, true);
    const size = dv.getUint32(at + 20, true);
    const nameLen = dv.getUint16(at + 28, true);
    const extraLen = dv.getUint16(at + 30, true);
    const commentLen = dv.getUint16(at + 32, true);
    const local = dv.getUint32(at + 42, true);
    const name = dec.decode(u8.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || hidden(name)) continue;
    const mime = imageMime(name);
    if (!mime) continue;
    if (flags & 1 || (method !== 0 && method !== 8) || size === 0xffffffff || images.length >= max) {
      skipped.push(name);
      continue;
    }
    if (dv.getUint32(local, true) !== LOC) {
      skipped.push(name);
      continue;
    }
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + size);
    try {
      images.push({ name: name.slice(name.lastIndexOf("/") + 1), mime, data: method === 0 ? raw.slice() : await inflate(raw) });
    } catch {
      skipped.push(name);
    }
  }
  return { images, skipped };
}
