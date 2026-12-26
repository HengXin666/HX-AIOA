// hxoad 重名报错 (身份名, 文件夹名同一句式); 并发时别人刚占了同一个名, 换下一个再试的次数
export const NAME_TAKEN = "已经有叫";
export const LABEL_TRIES = 5;
const LABEL_MAX = 32;

export const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** 撞名兜底的唯一身份名 (#23186): 名字截短接 6 位随机十六进制, 避开已知的。 */
export function uniqueLabel(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (;;) {
    const tail = "-" + randomHex(3);
    const s = base.slice(0, LABEL_MAX - tail.length) + tail;
    if (!used.has(s)) return s;
  }
}
