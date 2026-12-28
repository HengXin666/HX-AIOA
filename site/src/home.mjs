// 首页 (#2266): 段落顺序照参考站, 内容取真实数据; Hero, Agent 品牌跑马灯, 协作演示, 会话旁的工具, 插件, 手机, 开源, FAQ, 收尾
import { BRANDS } from "./icons.gen.mjs";
import { ic, fn, brandFace, btn, copyCmd, esc, REPO, zhDate } from "./layout.mjs";
import { agentsDemo, toolsTabs } from "./home-demo.mjs";
import { pluginsStrip, mobile, openSource, faq, finalCta } from "./home-more.mjs";

export const POSITIONING = "一个人的 All In One App: 消息总线 + Agent, 万物皆插件, 一套 Cloudflare 全私有部署。";
export const androidHref = (c) => c.versions.android?.url ?? `${REPO}/releases`;

// 真实推送的样子: 渠道与按钮照 docs/client/android/notifications.md (Agent 待确认带按钮, 告警, GitHub, 消息带 回复 / 标为已读)
export const PUSHES = [
  { ch: "Agent", icon: "agent", title: "等 恒心 确认", body: "工作流 需求到 PR: 调研结果要改三处, 没问题再开发", acts: ["拒绝", "批准"] },
  { ch: "GitHub", icon: "github", title: "HX-AIOA · CI 没过", body: "server-test 有 2 项失败, 点开看日志" },
  { ch: "告警", icon: "server", title: "主机 nas-01 磁盘 92%", body: "探针上报, 恢复后这条会原地改成已恢复" },
  { ch: "消息", icon: "messages-square", title: "需求评审 · 小明", body: "交互稿今晚更新, 列表页按电脑宽度重新排了", acts: ["回复", "标为已读"] },
];

export const pushCard = (p, cls = "") =>
  `<div class="push ${cls}"><span class="push-ic">${ic(p.icon)}</span><div class="push-b"><div class="push-t"><b>${p.ch}</b><span>现在</span></div><div class="push-h">${p.title}</div><p>${p.body}</p>${p.acts ? `<div class="push-a">${p.acts.map((a) => `<span>${a}</span>`).join("")}</div>` : ""}</div></div>`;

function hero(base, c) {
  const latest = c.releases[0];
  const v = c.versions;
  const pill = latest
    ? `<a class="vpill" href="${base}changelog/#v${latest.version}"><span class="vtag mono">v${latest.version}</span><span>看看更新了什么</span>${ic("chevron-right", "i")}</a>`
    : v.android
      ? `<a class="vpill" href="${v.android.url}" target="_blank" rel="noopener"><span class="vtag mono">${esc(v.android.tag)}</span><span>安卓最新版</span>${ic("chevron-right", "i")}</a>`
      : "";
  const plat = (href, icon, t) => `<a href="${href}">${icon}${t}</a>`;
  return `<section class="hero">
  <div class="hero-bg" aria-hidden="true"></div>
  <div class="wrap hero-c">
    <div class="rise r0">${pill}</div>
    <h1 class="rise r1">一条长连接,<br class="nb"> 一个入口。</h1>
    <p class="hero-sub rise r2">${POSITIONING}</p>
    <div class="hero-cta rise r3">
      ${btn("default", androidHref(c), v.android ? `下载安卓版 <span class="dim mono">${esc(v.android.tag)}</span>` : "下载安卓版", { lg: true, icon: ic("download"), ext: true })}
      ${btn("secondary", `${base}docs/deploy/docker/`, "部署自己的服务", { lg: true, after: ic("chevron-right", "i") })}
    </div>
    <div class="hero-cmd rise r4">${copyCmd("docker compose up -d --build")}<span class="muted sm">仓库根目录先 <code>cp .env.example .env</code> 填好密钥, 见 <a class="u" href="${base}docs/deploy/docker/">Docker 部署</a></span></div>
    <div class="plats rise r5">${plat(`${base}download/#android`, ic("smartphone"), "安卓")}${plat(`${base}download/#web`, ic("app-window"), "Web")}${plat(`${base}download/#cli`, ic("terminal"), "命令行")}${plat(`${base}docs/deploy/docker/`, ic("container"), "Docker 自托管")}${plat(`${base}docs/deploy/cloudflare/`, ic("cloud"), "Cloudflare")}</div>
  </div>
  <div class="wrap showcase">
    <div class="window rise r3">
      <div class="win-bar"><i></i><i></i><i></i><span class="mono">HX-AIOA · 需求评审</span></div>
      <img src="${base}assets/app-chat.webp" width="1800" height="1125" alt="HX-AIOA Web 端真实界面: 项目侧栏, 群聊与工作流等确认卡" fetchpriority="high">
    </div>
    <div class="phone mini rise r4" aria-hidden="true">
      <div class="ph-notch"></div>
      <div class="ph-lock"><div class="ph-date">${zhDate(c.builtAt.slice(0, 10)).slice(5)}</div><div class="ph-time mono">9:41</div></div>
      <div class="ph-stack" data-push-cycle>${PUSHES.slice(0, 3).map((p) => pushCard(p, "sm")).join("")}</div>
    </div>
    <div class="floats" aria-hidden="true">${pushCard(PUSHES[0], "f f1")}${pushCard(PUSHES[1], "f f2")}</div>
  </div>
</section>`;
}

const MARQUEE_SPLIT = 20;
function marquee() {
  const keys = Object.keys(BRANDS);
  const row = (list, rev) => `<div class="mq${rev ? " rev" : ""}"><div class="mq-t">${[...list, ...list].map((k, i) => `<span class="mq-i"${i >= list.length ? ' aria-hidden="true"' : ""}>${brandFace(k, 28)}<span>${esc(BRANDS[k].title)}</span></span>`).join("")}</div></div>`;
  return `<section class="brands">
  <div class="wrap"><div class="sec-h center reveal"><div class="eyebrow">${fn("agent")}支持的 Agent</div><h2 class="h2s">你用的 ${keys.length} 种 Agent, 都能接进群</h2><p class="lead">品牌标志与 App 接入窗口里的同一份; 本地命令行, 云端助理, 都按同一套外接令牌与权限接入。</p></div></div>
  ${row(keys.slice(0, MARQUEE_SPLIT), false)}${row(keys.slice(MARQUEE_SPLIT), true)}
</section>`;
}

export function home(base, c) {
  return [hero(base, c), marquee(), agentsDemo(base, c), toolsTabs(base, c), pluginsStrip(base, c), mobile(base, c), openSource(base, c), faq(base, c), finalCta(base, c)].join("\n");
}
