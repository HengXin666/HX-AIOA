// 头像件自测 (#394, #457, #462, #469, #757): 有图画图, 认得的 Agent 画品牌; 人与 Agent 没图画按种子组合的二次元头像, 群与工作区 / 项目 / 域没设画 PLACE_GLYPH; 都不配吉祥物, 不写首字; 人经 PersonAvatar 按 uid 取到真头像 (含自己)。node --import tsx client/web/src/ui/kit/avatar.check.tsx
import { renderToStaticMarkup } from "react-dom/server";
import { FACE_GLYPH, PLACE_GLYPH, PLACE_KINDS, POINT_AVATAR_FALLBACK, animeFace } from "@hx-aioa/protocol";
import { KitAvatar, KitAvatarStack, mascotIndex, type Face } from "./avatar";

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

// 人, 头像 id 还没拉到, 不认识的 Agent, 单聊, 系统来源: 都是按种子组合的二次元头像 (#757), 没有图也没有字; 种子是调用方给的 seed, 会话是会话 id, 都没有是名字
const PERSON: Face = { kind: "person", photo: undefined };
const animes = [
  ["没设头像的人", <KitAvatar face={{ ...PERSON, seed: "u1" }} name="小明" />, "u1"],
  ["头像 id 未拉到", <KitAvatar face={{ kind: "person", photo: "hash1" }} name="小红" />, "小红"],
  ["认不出品牌的 Agent", <KitAvatar face={{ kind: "agent", brand: true, seed: "ctx:g1" }} name="巡检" />, "ctx:g1"],
  ["单聊会话没头像", <KitAvatar face={{ kind: "chat", channel: "dm:u1:u2", photo: null }} name="阿杰" />, "dm:u1:u2"],
  ["系统来源", <KitAvatar face={{ kind: "other" }} name="系统" />, "系统"],
] as const;
for (const [what, el, seed] of animes) {
  const html = renderToStaticMarkup(el);
  ok(html.includes('data-avatar="anime"') && !html.includes('data-avatar="mascot"') && !html.includes(`data-glyph="${FACE_GLYPH}"`), `${what}: 兜底是二次元头像, 不配吉祥物, 不画人形`);
  ok(html.includes(`data-seed="${seed}"`) && html.includes(`data-point="${POINT_AVATAR_FALLBACK}"`), `${what}: 种子是 ${seed}, 挂在切点 ${POINT_AVATAR_FALLBACK}`);
  ok((html.match(/<path /g) ?? []).length === animeFace(seed).length, `${what}: 图层就是协议 animeFace 的那些`);
  ok(srcOf(html) === "" && textOf(html) === "", `${what}: 没有图片, 不写字 (实为 "${textOf(html)}")`);
  ok(html.includes("rounded-full"), `${what}: 圆形`);
}
const plain = (seed: string) => renderToStaticMarkup(<KitAvatar face={{ ...PERSON, seed }} name="同名" />);
ok(plain("u1") === plain("u1") && plain("u1") !== plain("u2"), "同一个种子画得一样, 不同的人画得不一样");

// 群与工作区 / 项目 / 域: 没设只画该类图形 (与安卓同名), 头像 id 没拉到也不配吉祥物; 早先选的图标库名字照画
for (const k of PLACE_KINDS) {
  for (const html of [renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: k }} name="开发组" />), renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: k, photo: "hash1", icon: "img:0123abcd" }} name="开发组" />)]) {
    ok(html.includes('data-avatar="place"') && !html.includes('data-avatar="mascot"'), `${k}: 没设不配吉祥物`);
    ok(html.includes(`data-glyph="${PLACE_GLYPH[k]}"`), `${k}: 图形是 ${PLACE_GLYPH[k]}`);
    ok(html.includes("lucide") && textOf(html) === "" && html.includes("rounded-full"), `${k}: 圆形图形, 不写字`);
  }
}
ok(renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: "project", icon: "rocket" }} name="产品组" />).includes('data-glyph="rocket"'), "选了图标库名字就画它");
const chatFace = (channel: string) => /data-(?:glyph|seed)="([^"]+)"/.exec(renderToStaticMarkup(<KitAvatar face={{ kind: "chat", channel, photo: null }} name="会话" />))?.[1];
ok(chatFace("1001") === PLACE_GLYPH.group && chatFace("dm:u1:u2") === "dm:u1:u2" && chatFace("system") === "system", "会话只有数字群号按群画, 其余按会话 id 画二次元头像");

// 有图画图, 认得的 Agent 画品牌
const photo = renderToStaticMarkup(<KitAvatar face={{ kind: "other", src: "https://example.com/a.png" }} name="小明" />);
ok(photo.includes('data-avatar="photo"') && srcOf(photo) === "https://example.com/a.png", "有图时画真头像");
const brand = renderToStaticMarkup(<KitAvatar face={{ kind: "agent", brand: "codex" }} name="Codex" />);
ok(brand.includes('data-avatar="brand"') && !brand.includes('data-avatar="face"'), "认得的 Agent 画品牌");
ok(!renderToStaticMarkup(<KitAvatar face={{ kind: "agent", brand: false }} name="Codex" />).includes('data-avatar="brand"'), "brand 为 false 时不按名字认品牌 (归进 其他 的产品)");

// 叠放 (Issue 指派人): 每个都是头像, 只有 +n 是字
const stack = renderToStaticMarkup(<KitAvatarStack people={["甲", "乙", "丙", "丁"].map((name) => ({ name, face: PERSON }))} max={3} />);
ok((stack.match(/data-avatar="anime"/g) ?? []).length === 3, "叠放三个二次元头像");
ok(textOf(stack) === "+1", `叠放只写 +n (实为 "${textOf(stack)}")`);

// 画人只经 PersonAvatar (#469): 只给 uid; 自己读登录账号, 列表没给头像的人按批问服务端 users/faces, 服务端也没有才画人形
const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const asked: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/auth/login")) return Response.json({ access: "a", refresh: "r", expiresIn: 3600, user: { id: "me", name: "me", display: "我", role: "owner", avatar: "hash-me" } });
  if (url.includes("/users/faces")) {
    asked.push(decodeURIComponent(url));
    return Response.json({ faces: { u2: "hash-u2" } });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;
const { login } = await import("../../core/auth");
const { faces: store } = await import("../../core/faces");
const { PersonAvatar } = await import("../people/PersonAvatar");
await login("me", "pw");
const photoOf = (html: string) => /data-photo="([^"]+)"/.exec(html)?.[1];
const person = (uid: string) => renderToStaticMarkup(<PersonAvatar uid={uid} name="某人" />);
ok(photoOf(person("me")) === "hash-me", "自己 (自己的消息, 我的页, 侧栏) 画账号头像");
ok(photoOf(renderToStaticMarkup(<PersonAvatar uid="u9" avatar="hash-u9" name="某人" />)) === "hash-u9", "调用方给了成员页的头像就直接画");
const before = person("u2");
ok(photoOf(before) === undefined && before.includes('data-avatar="anime"') && before.includes('data-seed="u2"'), "还没取到时先按 uid 画二次元头像");
person("u3");
const v = store.version;
for (let i = 0; i < 50 && store.version === v; i++) await new Promise((r) => setTimeout(r, 20));
ok(photoOf(person("u2")) === "hash-u2", "没在列表里给头像的成员也按 uid 取到真头像, 不是人形");
ok(asked.length === 1 && asked[0]!.endsWith("ids=u2,u3"), `同一屏的人凑一批问 (实为 ${asked.join(" | ")})`);
const none = person("u3");
ok(photoOf(none) === undefined && none.includes('data-avatar="anime"'), "服务端也没有头像的人才画二次元头像");
person("u3");
ok(asked.length === 1, "问过的人不再问");

console.log(`头像件自测通过: ${n} 项`);
