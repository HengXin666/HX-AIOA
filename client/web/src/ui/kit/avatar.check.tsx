// 头像件自测 (#394, #457, #462, #469): 有图画图, 认得的 Agent 画品牌; 人与 Agent 没图画 FACE_GLYPH, 群与工作区 / 项目 / 域没设画 PLACE_GLYPH; 都不配吉祥物, 不写首字; 人经 PersonAvatar 按 uid 取到真头像 (含自己)。node --import tsx client/web/src/ui/kit/avatar.check.tsx
import { renderToStaticMarkup } from "react-dom/server";
import { FACE_GLYPH, PLACE_GLYPH, PLACE_KINDS, SENDER_GLYPH, senderLook } from "@hx-aioa/protocol";
import { KitAvatar, KitAvatarStack, lookFace, mascotIndex, type Face } from "./avatar";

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
const PERSON: Face = { kind: "person", photo: undefined };
const glyphs = [
  ["没设头像的人", <KitAvatar face={PERSON} name="小明" />],
  ["头像 id 未拉到", <KitAvatar face={{ kind: "person", photo: "hash1" }} name="小红" />],
  ["认不出品牌的 Agent", <KitAvatar face={{ kind: "agent", brand: true }} name="巡检" />],
  ["单聊会话没头像", <KitAvatar face={{ kind: "chat", channel: "dm:u1:u2", photo: null }} name="阿杰" />],
  ["系统来源", <KitAvatar face={{ kind: "other" }} name="系统" />],
] as const;
for (const [what, el] of glyphs) {
  const html = renderToStaticMarkup(el);
  ok(html.includes('data-avatar="face"') && !html.includes('data-avatar="mascot"'), `${what}: 兜底是中性人形, 不配吉祥物`);
  ok(html.includes(`data-glyph="${FACE_GLYPH}"`), `${what}: 图形是 ${FACE_GLYPH}`);
  ok(srcOf(html) === "", `${what}: 没有图片`);
  ok(html.includes("lucide") && textOf(html) === "", `${what}: 不写字 (实为 "${textOf(html)}")`);
  ok(html.includes("rounded-full"), `${what}: 圆形`);
}
const plain = (name: string) => renderToStaticMarkup(<KitAvatar face={PERSON} name={name} />);
ok(plain("小明") === plain("阿杰"), "没图时不同的人画得一样, 不随名字随机");

// 群与工作区 / 项目 / 域: 没设只画该类图形 (与安卓同名), 头像 id 没拉到也不配吉祥物; 早先选的图标库名字照画
for (const k of PLACE_KINDS) {
  for (const html of [renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: k }} name="开发组" />), renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: k, photo: "hash1", icon: "img:0123abcd" }} name="开发组" />)]) {
    ok(html.includes('data-avatar="place"') && !html.includes('data-avatar="mascot"'), `${k}: 没设不配吉祥物`);
    ok(html.includes(`data-glyph="${PLACE_GLYPH[k]}"`), `${k}: 图形是 ${PLACE_GLYPH[k]}`);
    ok(html.includes("lucide") && textOf(html) === "" && html.includes("rounded-full"), `${k}: 圆形图形, 不写字`);
  }
}
ok(renderToStaticMarkup(<KitAvatar face={{ kind: "place", place: "project", icon: "rocket" }} name="产品组" />).includes('data-glyph="rocket"'), "选了图标库名字就画它");
const chatGlyph = (channel: string) => /data-glyph="([^"]+)"/.exec(renderToStaticMarkup(<KitAvatar face={{ kind: "chat", channel, photo: null }} name="会话" />))?.[1];
ok(chatGlyph("1001") === PLACE_GLYPH.group && chatGlyph("dm:u1:u2") === FACE_GLYPH && chatGlyph("system") === "bell", "会话只有数字群号按群画, 系统通知群画铃铛 (#859)");

// 系统发送者 (#859): 琉璃圆 + 来源图形, 经协议 senderLook 取, 不上色不写字; 主人设了图画图; 认不出的来源仍是人形
for (const [sid, g] of Object.entries(SENDER_GLYPH)) {
  const html = renderToStaticMarkup(<KitAvatar face={lookFace(senderLook({ sid }))} name={sid} />);
  ok(html.includes('data-avatar="system"') && html.includes(`data-glyph="${g}"`), `${sid}: 画 ${g}`);
  ok(textOf(html) === "" && html.includes("rounded-full") && !html.includes("style=\"background"), `${sid}: 圆形, 不写字, 不按来源上色`);
}
ok(renderToStaticMarkup(<KitAvatar face={lookFace(senderLook({ sid: "system:cloud-agent", icon: "bot" }))} name="云 Agent" />).includes('data-glyph="sparkles"'), "来源自带的机器人图标不当头像");
ok(renderToStaticMarkup(<KitAvatar face={lookFace(senderLook({ sid: "src_x" }))} name="来源" />).includes(`data-glyph="${FACE_GLYPH}"`), "认不出的来源画人形");

// 有图画图, 认得的 Agent 画品牌
const photo = renderToStaticMarkup(<KitAvatar face={{ kind: "other", src: "https://example.com/a.png" }} name="小明" />);
ok(photo.includes('data-avatar="photo"') && srcOf(photo) === "https://example.com/a.png", "有图时画真头像");
const brand = renderToStaticMarkup(<KitAvatar face={{ kind: "agent", brand: "codex" }} name="Codex" />);
ok(brand.includes('data-avatar="brand"') && !brand.includes('data-avatar="face"'), "认得的 Agent 画品牌");
ok(!renderToStaticMarkup(<KitAvatar face={{ kind: "agent", brand: false }} name="Codex" />).includes('data-avatar="brand"'), "brand 为 false 时不按名字认品牌 (归进 其他 的产品)");

// 叠放 (Issue 指派人): 每个都是头像, 只有 +n 是字
const stack = renderToStaticMarkup(<KitAvatarStack people={["甲", "乙", "丙", "丁"].map((name) => ({ name, face: PERSON }))} max={3} />);
ok((stack.match(/data-avatar="face"/g) ?? []).length === 3, "叠放三个中性人形");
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
ok(photoOf(before) === undefined && before.includes('data-avatar="face"'), "还没取到时先画人形");
person("u3");
const v = store.version;
for (let i = 0; i < 50 && store.version === v; i++) await new Promise((r) => setTimeout(r, 20));
ok(photoOf(person("u2")) === "hash-u2", "没在列表里给头像的成员也按 uid 取到真头像, 不是人形");
ok(asked.length === 1 && asked[0]!.endsWith("ids=u2,u3"), `同一屏的人凑一批问 (实为 ${asked.join(" | ")})`);
const none = person("u3");
ok(photoOf(none) === undefined && none.includes('data-avatar="face"'), "服务端也没有头像的人才画人形");
person("u3");
ok(asked.length === 1, "问过的人不再问");

console.log(`头像件自测通过: ${n} 项`);
