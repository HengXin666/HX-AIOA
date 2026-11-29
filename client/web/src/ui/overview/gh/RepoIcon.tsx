import { GitFork } from "lucide-react";
import { useState } from "react";

// 仓库图标 (#186): fork 来的是分叉图标; 别人的仓库用 owner 的 GitHub 头像; 自己的仓库用按名字生成的对称像素图案
// (和 GitHub 默认头像同一种 5x5 左右对称格子), 每个仓库一个固定图案, 颜色跟卡片里的序列色, 比首字母耐看也好认。
const GRID = 5;
const HALF = 3;
const CELL = 2.4;
const PAD = 2;
const VIEW = GRID * CELL + PAD * 2;
const MIN_ON = 6;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 5x5 左右对称的点阵: 只定左边三列, 右边镜像; 点太少就换一种种子再算。 */
export function identicon(seed: string): boolean[][] {
  for (let salt = 0; ; salt++) {
    const h = hash(`${seed}#${salt}`);
    const rows = Array.from({ length: GRID }, () => Array.from({ length: GRID }, () => false));
    let on = 0;
    for (let y = 0; y < GRID; y++)
      for (let x = 0; x < HALF; x++) {
        // 15 格各取哈希的一位
        const bit = ((h >>> (y * HALF + x)) & 1) === 1;
        rows[y]![x] = bit;
        rows[y]![GRID - 1 - x] = bit;
        if (bit) on += x === HALF - 1 ? 1 : 2;
      }
    if (on >= MIN_ON || salt > 8) return rows;
  }
}

export function RepoIcon({ repo, fork, mine, tone, tint }: { repo: string; fork?: boolean; mine: boolean; tone: string; tint: string }) {
  const owner = repo.split("/")[0] ?? "";
  const [broken, setBroken] = useState(false);
  const box = "grid size-8 shrink-0 place-items-center overflow-hidden rounded-lg";
  if (fork)
    return (
      <span className={box} style={{ color: tone, background: tint }}>
        <GitFork className="size-4" />
      </span>
    );
  if (!mine && owner && !broken)
    return (
      <span className={`${box} bg-muted ring-1 ring-border`}>
        <img src={`https://github.com/${encodeURIComponent(owner)}.png?size=64`} alt="" loading="lazy" className="size-full object-cover" onError={() => setBroken(true)} />
      </span>
    );
  const cells = identicon(repo);
  return (
    <span className={box} style={{ background: tint }} title={repo}>
      <svg viewBox={`0 0 ${VIEW} ${VIEW}`} className="size-full" aria-hidden>
        {cells.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={PAD + x * CELL} y={PAD + y * CELL} width={CELL} height={CELL} rx={0.5} fill={tone} /> : null)))}
      </svg>
    </span>
  );
}

/** 列表里最常见的 owner 当作 "自己"。 */
export function selfOwner(repos: string[]): string | undefined {
  const n = new Map<string, number>();
  for (const r of repos) {
    const o = r.split("/")[0] ?? "";
    n.set(o, (n.get(o) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}
