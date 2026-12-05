// 头像件自测 (#394): 没有图时只画仓库吉祥物图, 不写首字; 两端同一个哈希选图。node --import tsx client/web/src/ui/kit/avatar.check.tsx
import { renderToStaticMarkup } from "react-dom/server";
import { KitAvatar, KitAvatarStack, MASCOTS, mascotIndex } from "./avatar";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 与安卓 HomeAvatarTest 的 "两端同一个哈希" 同一组种子与结果
const PARITY: [string, number][] = [
  ["u1", 3],
  ["开发群", 2],
  ["codex", 0],
  ["小明", 0],
  ["p1", 10],
];
for (const [seed, i] of PARITY) ok(mascotIndex(seed) === i, `mascotIndex("${seed}") 应为 ${i}, 实为 ${mascotIndex(seed)}`);

const srcOf = (html: string) => /<img[^>]*src="([^"]+)"/.exec(html)?.[1] ?? "";
const textOf = (html: string) => html.replace(/<[^>]*>/g, "");

// 人, 群, 头像 id 还没拉到, 不认识的 Agent: 都是吉祥物图, 没有字
for (const [what, el] of [
  ["人", <KitAvatar name="小明" />],
  ["群", <KitAvatar name="开发群" seed="g:dev" />],
  ["头像 id 未拉到", <KitAvatar id="hash1" name="小红" />],
  ["认不出品牌的 Agent", <KitAvatar name="巡检" agent />],
] as const) {
  const html = renderToStaticMarkup(el);
  ok(html.includes('data-avatar="mascot"'), `${what}: 兜底是吉祥物图`);
  ok(MASCOTS.includes(srcOf(html)), `${what}: 图来自仓库吉祥物`);
  ok(textOf(html) === "", `${what}: 不写字 (实为 "${textOf(html)}")`);
  ok(html.includes("rounded-full"), `${what}: 圆形`);
}
ok(srcOf(renderToStaticMarkup(<KitAvatar name="开发群" seed="g:dev" />)) === MASCOTS[mascotIndex("g:dev")], "seed 决定吉祥物");

// 有图画图, 认得的 Agent 画品牌
const photo = renderToStaticMarkup(<KitAvatar name="小明" src="https://example.com/a.png" />);
ok(photo.includes('data-avatar="photo"') && srcOf(photo) === "https://example.com/a.png", "有图时画真头像");
const brand = renderToStaticMarkup(<KitAvatar name="Codex" agent="codex" />);
ok(brand.includes('data-avatar="brand"') && !brand.includes('data-avatar="mascot"'), "认得的 Agent 画品牌");

// 叠放 (Issue 指派人): 每个都是头像图, 只有 +n 是字
const stack = renderToStaticMarkup(<KitAvatarStack people={[{ name: "甲" }, { name: "乙" }, { name: "丙" }, { name: "丁" }]} max={3} />);
ok((stack.match(/data-avatar="mascot"/g) ?? []).length === 3, "叠放三张吉祥物");
ok(textOf(stack) === "+1", `叠放只写 +n (实为 "${textOf(stack)}")`);

console.log(`头像件自测通过: ${n} 项`);
