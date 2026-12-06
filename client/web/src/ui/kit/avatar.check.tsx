// 头像件自测 (#394, #457, #462): 有图画图, 认得的 Agent 画品牌; 人与 Agent 没图画 FACE_GLYPH, 群与工作区 / 项目 / 域没设画 PLACE_GLYPH; 都不配吉祥物, 不写首字。node --import tsx client/web/src/ui/kit/avatar.check.tsx
import { renderToStaticMarkup } from "react-dom/server";
import { FACE_GLYPH, PLACE_GLYPH, PLACE_KINDS } from "@hx-aioa/protocol";
import { chatPlace, KitAvatar, KitAvatarStack, mascotIndex } from "./avatar";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 云 Agent 账号的默认形象 (#187, 可自选) 仍是看板娘: 与安卓 HomeAvatarTest 同一组种子与结果; 人与 Agent 的头像兜底不再用它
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

// 人, 头像 id 还没拉到, 不认识的 Agent: 都是同一个中性人形, 没有图也没有字, 换名字画得一样 (不按种子挑)
const faces = [
  ["人", <KitAvatar name="小明" />],
  ["头像 id 未拉到", <KitAvatar id="hash1" name="小红" />],
  ["认不出品牌的 Agent", <KitAvatar name="巡检" agent />],
] as const;
for (const [what, el] of faces) {
  const html = renderToStaticMarkup(el);
  ok(html.includes('data-avatar="face"') && !html.includes('data-avatar="mascot"'), `${what}: 兜底是中性人形, 不配吉祥物`);
  ok(html.includes(`data-glyph="${FACE_GLYPH}"`), `${what}: 图形是 ${FACE_GLYPH}`);
  ok(srcOf(html) === "", `${what}: 没有图片`);
  ok(html.includes("lucide") && textOf(html) === "", `${what}: 不写字 (实为 "${textOf(html)}")`);
  ok(html.includes("rounded-full"), `${what}: 圆形`);
}
const plain = (name: string) => renderToStaticMarkup(<KitAvatar name={name} />);
ok(plain("小明") === plain("阿杰"), "没图时不同的人画得一样, 不随名字随机");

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
ok(brand.includes('data-avatar="brand"') && !brand.includes('data-avatar="face"'), "认得的 Agent 画品牌");

// 叠放 (Issue 指派人): 每个都是头像, 只有 +n 是字
const stack = renderToStaticMarkup(<KitAvatarStack people={[{ name: "甲" }, { name: "乙" }, { name: "丙" }, { name: "丁" }]} max={3} />);
ok((stack.match(/data-avatar="face"/g) ?? []).length === 3, "叠放三个中性人形");
ok(textOf(stack) === "+1", `叠放只写 +n (实为 "${textOf(stack)}")`);

console.log(`头像件自测通过: ${n} 项`);
