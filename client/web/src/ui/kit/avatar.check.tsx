// 头像件自测 (#394, #457): 人与 Agent 没有图时画仓库吉祥物图; 群与工作区 / 项目 / 域没设头像画 PLACE_GLYPH, 不配吉祥物; 都不写首字。node --import tsx client/web/src/ui/kit/avatar.check.tsx
import { renderToStaticMarkup } from "react-dom/server";
import { PLACE_GLYPH, PLACE_KINDS } from "@hx-aioa/protocol";
import { chatPlace, KitAvatar, KitAvatarStack, MASCOTS, mascotIndex } from "./avatar";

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
  ["来源会话", <KitAvatar name="开发群" seed="g:dev" />],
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

// 群与工作区 / 项目 / 域: 没设只画该类图形 (与安卓同名), 头像 id 没拉到也不配吉祥物; 早先选的图标库名字照画
for (const k of PLACE_KINDS) {
  for (const html of [renderToStaticMarkup(<KitAvatar place={k} name="开发组" />), renderToStaticMarkup(<KitAvatar place={k} id="hash1" icon="img:0123abcd" name="开发组" />)]) {
    ok(html.includes('data-avatar="place"') && !html.includes('data-avatar="mascot"'), `${k}: 没设不配吉祥物`);
    ok(html.includes(`data-glyph="${PLACE_GLYPH[k]}"`), `${k}: 图形是 ${PLACE_GLYPH[k]}`);
    ok(html.includes("lucide") && textOf(html) === "" && html.includes("rounded-full"), `${k}: 圆形图形, 不写字`);
  }
}
ok(renderToStaticMarkup(<KitAvatar place="project" icon="rocket" name="产品组" />).includes('data-glyph="rocket"'), "选了图标库名字就画它");
ok(chatPlace("1001") === "group" && chatPlace("dm:u1:u2") === undefined && chatPlace("system") === undefined, "只有数字群号算群");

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
