import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER } from "./sdk-fixture";
import { memSql } from "./sql";

// 云 Agent 附件代理: 引用改写规则, 消息与事件流带代理地址, 代理转上游附件接口 (令牌, 类型, 大小, 跳转, 404)
const P = await import("@hx-aioa/protocol");
const { CloudAgentService } = await import("../src/cloud-agent/service");
const { proxyMedia } = await import("../src/cloud-agent/media");

const env = { TOKEN_SECRET: "s3cret" } as never;
const BASE = "https://cloud.example.com/ba";
const PNG = new Uint8Array([137, 80, 78, 71]);

type Seen = { url: string; auth: string | null };
async function setup(reply: (u: URL) => Response) {
  const seen: Seen[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    seen.push({ url: u.href, auth: new Headers(init?.headers).get("authorization") });
    const k = u.pathname.replace("/ba/api/v1", "");
    if (k === "/health") return Response.json({ ok: true });
    if (k === "/workspace") return Response.json({ ok: true, workspace: { groups: [], bots: [], accounts: {} } });
    return reply(u);
  }) as typeof globalThis.fetch;
  const s = new CloudAgentService(env, memSql(), "p_ca_gw", fetch, "p_ca_sent", "p_ca_dl", OWNER);
  const g = await s.add({ name: "VPS", base: BASE, token: "t_1" }, 1);
  return { s, id: g.id, seen };
}

test("附件引用: 签名直链原样, Hark 内部引用 / 相对路径 / 同 base 走代理, 别的协议与跨站不收", () => {
  const at = { gateway: "gw1", accountId: "a1", base: BASE };
  assert.deepEqual(P.cloudMediaLink("https://s3.x/a.png?sig=1", at), { url: "https://s3.x/a.png?sig=1" });
  assert.deepEqual(P.cloudMediaLink("harkatt://k/a.png", at), { proxy: "harkatt://k/a.png" });
  assert.deepEqual(P.cloudMediaLink("harkfile://f1", at), { proxy: "harkfile://f1" });
  assert.deepEqual(P.cloudMediaLink("files/a.png", at), { proxy: "files/a.png" });
  assert.deepEqual(P.cloudMediaLink(`${BASE}/api/v1/x.png`, at), { proxy: `${BASE}/api/v1/x.png` });
  assert.deepEqual(P.cloudMediaLink("https://cloud.example.com/other.png", at), { url: "https://cloud.example.com/other.png" });
  assert.equal(P.cloudMediaLink("javascript:alert(1)", at), null);
  assert.equal(P.cloudMediaLink("//evil.com/a", at), null);
  assert.equal(P.isCloudMediaRef("harkatt://k", BASE), true);
  assert.equal(P.isCloudMediaRef("../../etc", BASE), true);
  assert.equal(P.isCloudMediaRef("https://evil.com/a", BASE), false);
  assert.equal(P.isCloudMediaRef("https://cloud.example.com/bad/x", BASE), false);
  assert.equal(P.isCloudMediaRef("https://u:p@cloud.example.com/ba/x", BASE), false);
  assert.equal(P.isCloudMediaRef("file:///etc/passwd", BASE), false);
  assert.equal(P.isCloudMediaRef("a\nb", BASE), false);
  assert.equal(P.isCloudMediaRef("x".repeat(P.CLOUD_AGENT_MEDIA_REF_MAX + 1), BASE), false);
  assert.equal(P.cloudMediaTypeOk("image/png; q=1"), true);
  assert.equal(P.cloudMediaTypeOk("image/svg+xml"), false);
  assert.equal(P.cloudMediaTypeOk("text/html"), false);
  assert.equal(P.isCloudMediaHubUrl("/api/v1/x"), true);
  assert.equal(P.isCloudMediaHubUrl("//x.com/a"), false);
});

test("parseCloudMedia: 有接入与账号才改写成代理地址, signedUrl 优先直链", () => {
  const at = { gateway: "gw1", accountId: "a1", base: BASE };
  const raw = [
    { kind: "image", path: "harkatt://k/a b.png", name: "a.png", mimeType: "image/png" },
    { name: "r.pdf", path: "harkatt://k/r.pdf", signedUrl: "https://s3.x/r.pdf?sig=1", mimeType: "application/pdf", sizeBytes: 9 },
  ];
  const media = P.parseCloudMedia(raw, at)!;
  assert.equal(media[0]!.url, "/api/v1/cloud-agent/gateways/gw1/media?accountId=a1&ref=harkatt%3A%2F%2Fk%2Fa%20b.png");
  assert.equal(media[1]!.url, "https://s3.x/r.pdf?sig=1");
  assert.equal(media[1]!.size, 9);
  assert.equal(P.parseCloudMedia(raw, { gateway: "gw1", base: BASE })![0]!.url, undefined);
  assert.equal(P.parseCloudMedia(raw)![0]!.url, undefined);
  const ev = P.parseCloudAgentStreamEvent(JSON.stringify({ type: "message_delta", accountId: "a2", messageId: "m", text: "", media: [raw[0]] }), { gateway: "gw1", base: BASE });
  assert.ok(ev && ev.type === "delta");
  assert.match(ev.media![0]!.url!, /accountId=a2&ref=harkatt/);
});

test("会话消息: 附件带这条接入与账号的代理地址", async () => {
  const { s, id } = await setup(() => Response.json({ ok: true, messages: [{ id: "m1", role: "assistant", text: "", createdAt: 1, artifacts: [{ name: "图.png", path: "harkatt://k", mimeType: "image/png" }] }] }));
  const [m] = (await s.projectMessages(id, "a1", "p1")).messages;
  assert.equal(m!.media![0]!.url, P.cloudMediaProxyUrl(id, "a1", "harkatt://k"));
});

test("会话消息: BotArk 真实形状 (media 的 /api/files 相对路径) 改写成代理, 代理按原 ref 取上游 PNG", async () => {
  const ref = "/api/files/s1/artifact?key=sessions%2Fs1%2Fuploads%2Fe2d%2F2-ui.png";
  const { s, id, seen } = await setup((u) =>
    u.pathname.endsWith("/artifacts")
      ? new Response(PNG, { headers: { "content-type": "image/png", "content-length": "4" } })
      : Response.json({ ok: true, messages: [{ id: "m1", role: "assistant", text: "", createdAt: 1, media: [{ kind: "image", path: ref, name: "2-ui.png", mimeType: "image/png" }] }] }),
  );
  const [m] = (await s.projectMessages(id, "a1", "p1")).messages;
  const x = m!.media![0]!;
  assert.deepEqual([x.kind, x.name, x.mime, m!.text], ["image", "2-ui.png", "image/png", "[图片] 2-ui.png"]);
  const hub = new URL(x.url!, "https://hub.example");
  assert.equal(hub.pathname, `/api/v1/cloud-agent/gateways/${id}/media`);
  assert.equal(hub.searchParams.get("ref"), ref);
  const res = await proxyMedia(s, id, hub.searchParams.get("accountId")!, hub.searchParams.get("ref")!);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(seen.at(-1)!.url, `${BASE}/api/v1/accounts/a1/artifacts?ref=${encodeURIComponent(ref)}`);
});

// BotArk 对没名字没类型的 Hark 附件 (harkIpc mapHarkMedia: 名字取路径末段 "artifact", 扩展名藏在 key 里) 给的形状
test("会话消息: Hark 附件没名字没类型 (kind=file, name=artifact) 仍按 key 的扩展名认成图片并给出真名", async () => {
  const ref = "/api/files/s1/artifact?key=sessions%2Fs1%2Fuploads%2Fe2d%2Fshot-1.png";
  const { s, id } = await setup(() =>
    Response.json({ ok: true, messages: [{ id: "m1", role: "assistant", text: "", createdAt: 1, media: [{ kind: "file", path: ref, name: "artifact" }, { kind: "file", path: "harkatt://k/r.pdf", name: "artifact" }] }] }),
  );
  const [m] = (await s.projectMessages(id, "a1", "p1")).messages;
  assert.deepEqual(m!.media!.map((x) => [x.kind, x.name]), [["image", "shot-1.png"], ["file", "r.pdf"]]);
  assert.equal(P.cloudMediaIsImage("file", "", ["artifact", "harkatt://k/a.JPG?x=1"]), true);
  assert.equal(P.cloudMediaIsImage("file", "image/webp", []), true);
  assert.equal(P.cloudMediaIsImage("file", "", ["a.svg", "artifact"]), false);
  assert.equal(P.cloudMediaRefName("harkatt://k/a%20b.png"), "a b.png");
  assert.equal(P.cloudMediaRefName("harkatt://photo.png"), "");
  assert.equal(P.cloudMediaName(["artifact", "shot.png"], []), "shot.png");
  assert.equal(P.parseCloudMedia([{ path: "/api/files/s/artifact?key=k%2Fa.png", downloadUrl: "https://s3.x/download?sig=1" }])![0]!.name, "a.png");
});

test("会话消息翻页: before 透传给上游, 有 hasMore 才回翻页字段, 旧云端只给一页", async () => {
  const { s, id, seen } = await setup((u) =>
    Response.json(u.searchParams.get("before") ? { ok: true, messages: [], hasMore: false, nextBefore: null } : { ok: true, messages: [{ id: "m1", role: "user", text: "x", createdAt: 1 }], hasMore: true, nextBefore: "eyJza2lwIjoxfQ" }),
  );
  const first = await s.projectMessages(id, "a1", "p1", 10);
  assert.deepEqual([first.hasMore, first.nextBefore, first.messages.length], [true, "eyJza2lwIjoxfQ", 1]);
  const older = await s.projectMessages(id, "a1", "p1", 10, first.nextBefore!);
  assert.match(seen.at(-1)!.url, /limit=10&before=eyJza2lwIjoxfQ$/);
  assert.deepEqual([older.hasMore, older.nextBefore], [false, null]);
  const old = await setup(() => Response.json({ ok: true, messages: [] }));
  const page = await old.s.projectMessages(old.id, "a1", "p1");
  assert.equal("hasMore" in page, false);
  assert.deepEqual(P.cloudPageOf({ hasMore: true, nextBefore: "坏/游标" }), { hasMore: false, nextBefore: null });
  assert.equal(P.isCloudAgentCursor("a_b-C9"), true);
  assert.equal(P.isCloudAgentCursor("a.b"), false);
});

test("代理: 带令牌转上游附件接口, 回传类型与安全头", async () => {
  const { s, id, seen } = await setup(() => new Response(PNG, { headers: { "content-type": "image/png", "content-length": "4" } }));
  const res = await proxyMedia(s, id, "a1", "harkatt://k/a.png");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy")!, /sandbox/);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);
  const last = seen.at(-1)!;
  assert.equal(last.url, `${BASE}/api/v1/accounts/a1/artifacts?ref=harkatt%3A%2F%2Fk%2Fa.png`);
  assert.equal(last.auth, "Bearer t_1");
});

test("代理: 404 照旧 (云端暂未提供下载), 跨站 ref 400, svg 415, 超大 413", async () => {
  const fail = async (p: Promise<unknown>, status: number) => assert.equal(((await p.then(() => null, (e) => e)) as { status: number }).status, status);
  const gone = await setup(() => Response.json({ ok: false }, { status: 404 }));
  await fail(proxyMedia(gone.s, gone.id, "a1", "harkatt://k"), 404);
  await fail(proxyMedia(gone.s, gone.id, "a1", "https://evil.com/a.png"), 400);
  const svg = await setup(() => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }));
  await fail(proxyMedia(svg.s, svg.id, "a1", "harkatt://k"), 415);
  const big = await setup(() => new Response(PNG, { headers: { "content-type": "image/png", "content-length": String(P.CLOUD_AGENT_MEDIA_MAX_BYTES + 1) } }));
  await fail(proxyMedia(big.s, big.id, "a1", "harkatt://k"), 413);
});

test("代理: 跳到对象存储的签名地址时不带令牌, 跳到 http 拒绝", async () => {
  const hop = await setup((u) =>
    u.hostname === "s3.x" ? new Response(PNG, { headers: { "content-type": "image/png" } }) : new Response(null, { status: 302, headers: { location: "https://s3.x/a.png?sig=1" } }),
  );
  const res = await proxyMedia(hop.s, hop.id, "a1", "harkatt://k");
  assert.equal(res.status, 200);
  assert.equal(hop.seen.at(-1)!.url, "https://s3.x/a.png?sig=1");
  assert.equal(hop.seen.at(-1)!.auth, null);
  const plain = await setup(() => new Response(null, { status: 302, headers: { location: "http://s3.x/a.png" } }));
  const e = (await proxyMedia(plain.s, plain.id, "a1", "harkatt://k").catch((x) => x)) as { status: number };
  assert.equal(e.status, 502);
});

test("原始记录 (#2120 三): raw=1 才回上游原样, 与 messages 同序, 密钥类键隐藏; 不带时回包不变", async () => {
  const up = [
    { id: "m1", role: "assistant", text: "", createdAt: 1, blocks: [{ type: "weird_block", x: 1 }], accessToken: "t0", meta: { apiKey: "k", note: "n" } },
    { id: "m2", role: "user", text: "hi", createdAt: 2 },
  ];
  const { s, id } = await setup(() => Response.json({ ok: true, messages: up }));
  const plain = await s.projectMessages(id, "a1", "p1");
  assert.equal("raw" in plain, false);
  const page = await s.projectMessages(id, "a1", "p1", 10, undefined, true);
  assert.equal(page.raw!.length, page.messages.length);
  assert.deepEqual(page.raw![0], { ...up[0], accessToken: P.CLOUD_RAW_HIDDEN, meta: { apiKey: P.CLOUD_RAW_HIDDEN, note: "n" } });
  assert.deepEqual(page.raw![1], up[1]);
  assert.deepEqual(P.cloudRawScrub({ signedUrl: "https://s3/x?sig=1", token: "" }), { signedUrl: "https://s3/x?sig=1", token: "" });
});
