// 首页 9 段 (图例 v2 第 03 节): Hero, 三类交互, 消息总线, Agent, 插件市场, 全私有部署, 开源与贡献墙, 常见问题, 结尾 CTA; 能力与图标对齐真实产品 (#2220)
import { AGENT_KINDS, BRANDS } from "./icons.gen.mjs";
import { ic, fn, brandFace, avatar, personHref, btn, copyCmd, esc, REPO, blob } from "./layout.mjs";

const card = (icon, t, d) => `<div class="card"><span class="tile">${icon}</span><h3>${t}</h3><p>${d}</p></div>`;
const WALL_BRANDS = ["claude", "codex", "gemini", "hark", "copilot", "cursor", "qwen", "kimi", "opencode", "deepseek", "droid", "amp"];

// 产品示意: 群里一段真实形态的对话; 头像用 GitHub 头像, 品牌标志与插件清单图标, 不用首字母
function demo(c) {
  const owner = c.contributors.find((p) => !p.agent) ?? null;
  const who = owner ? avatar(owner, 32) : `<span class="av src">${fn("messages", "i")}</span>`;
  const src = (icon) => `<span class="av src">${ic(icon)}</span>`;
  const row = (av, name, tag, body) => `<div class="msg">${av}<div><div class="who">${name}${tag ? ` <em>${tag}</em>` : ""}</div><div class="bubble">${body}</div></div></div>`;
  return `<div class="win" aria-label="产品示意: 群里的消息总线与 Agent">
  <div class="bar">${fn("group", "i")}<span>产品开发 · 5 人, 3 个 Agent</span><span class="sp"></span>${fn("topic", "i")}${fn("todo", "i")}</div>
  <div class="body">
    ${row(src("github"), "GitHub 接入", "插件", "deploy 失败: server-test 有 2 项没过")}
    ${row(who, owner ? esc(owner.name) : "主人", "", `<span class="at">@Codex</span> 看下为什么挂了, 修好开 PR`)}
    ${row(avatar({ agent: true, brand: "codex", name: "Codex" }, 32), "Codex", "本地 Agent", `已定位: 时区边界用例写死了 UTC+8。已在分支修好并开了 PR<div class="kv"><span class="ok">● CI 通过</span><span>3 文件 · +18 −6</span><span>用时 4 分</span></div>`)}
    ${row(src("mail"), "邮件", "插件", "Cloudflare 本月用量: 免费额度的 3.2%")}
  </div>
</div>`;
}

const FAQ = [
  ["它和企业 IM, Agent 工作台有什么不同?", "HX-AIOA 是给一个人 (和他的 Agent) 用的: 消息, 通知, 代码和 Agent 在同一份上下文里。它不替代邮箱, GitHub 或 Agent 本身, 而是站在它们之上, 打开就知道现在怎么样, 能做什么。"],
  ["要花钱吗?", "代码开源。服务端跑在你自己的 Cloudflare 账号的免费额度里, 项目给自己定了红线: 全账号每天不超过免费额度的 10%。要跑重活时可以再接一台自己的 VPS。"],
  ["数据放在哪?", "全在你自己的账号里: 消息存在你的 Durable Object, 插件数据存插件自己的后端或你的 VPS。没有我们托管的中心服务器。"],
  ["支持哪些平台?", "安卓 App 和 Web, 另有 hxaioa 命令行给 Agent 和脚本用。Web 端按电脑宽度设计, 手机浏览器打开会给安卓下载页 (网页终端与 Docker 页除外)。"],
  ["现在能用在正式场景吗?", "项目在破坏性开发期: 接口, 存储, 界面随时推倒重来, 不保兼容。适合愿意跟着折腾的人, 功能以 main 上的代码为准。"],
  ["我能写插件吗?", "能。邮件, GitHub, 网盘, 待办这些都是插件, 和你写的插件走同一套切面与视图插槽。可以上架官方源, 也可以挂自己的私有源。"],
];

const BUS_FEATS = [["group", "群与单聊"], ["reply", "引用回复与 @"], ["forward", "合并转发"], ["recall", "撤回"], ["favorite", "收藏"], ["pick", "精选"], ["topic", "议题"], ["todo", "待办"]];

export const pluginCard = (p, base, extra = "") =>
  `<a class="card plugin" href="${base}plugins/#${p.id}"><div class="top"><span class="tile">${ic(p.icon || "puzzle")}</span><div><h3>${esc(p.name)}</h3><span class="muted mono sm">v${p.version}</span></div></div><p>${esc(p.summary)}</p>${extra}</a>`;

export function home(base, c) {
  const plugins = c.plugins.slice(0, 6).map((p) => pluginCard(p, base)).join("");
  const people = c.contributors.slice(0, 8).map((p) => `<a class="card person" href="${personHref(p)}" target="_blank" rel="noopener">${avatar(p)}<div><b>${esc(p.name)}</b><span class="muted sm">${p.commits} 次提交${p.agent ? " · Agent" : p.login ? ` · @${p.login}` : ""}</span></div></a>`).join("");
  const ver = c.latestCli ? `命令行 ${c.latestCli} · 看看更新了什么` : "看看最近更新了什么";
  const kinds = AGENT_KINDS.map((k) => `<li><b>${k.title}</b>: ${k.line}</li>`).join("");
  const brands = WALL_BRANDS.filter((k) => BRANDS[k]).map((k) => brandFace(k, 44, "bm")).join("");
  return `
<div class="wrap"><div class="hero">
  <div>
    <a class="pill" href="${base}changelog/">${ver}${ic("arrow-right", "i")}</a>
    <h1>一条长连接,<br>一个入口。</h1>
    <p class="lead">消息、服务器、代码和 Agent 都在这里, 看得见, 接得住, 能动手。一个人的 All In One App, 一套 Cloudflare 全私有部署。</p>
    <div class="cta">${btn("default", `${base}download/`, "下载", { lg: true, icon: ic("download") })}${btn("secondary", `${base}download/#web`, "打开 Web", { lg: true })}</div>
    <div class="steps"><span class="muted sm">自己部署 (docker), 两步:</span>${copyCmd("cp .env.example .env")}${copyCmd("docker compose up -d --build")}<a class="link sm" href="${blob("docs/deploy/docker.md")}" target="_blank" rel="noopener">先在 .env 填好 AUTH_TOKEN 等密钥, 见 Docker 部署文档 →</a></div>
  </div>
  ${demo(c)}
</div></div>

<section id="three"><div class="wrap">
  <div class="eyebrow">三类交互</div>
  <h2>所有软件交互, 归根到底只有三类</h2>
  <p class="lead">HX-AIOA 的本体是「消息总线 + Agent」, 图表谁都做得出来, 难的是后两样。</p>
  <div class="grid g3 mt">
    ${card(fn("serverBoard"), "只读数据图表", "给人看的状态与走势。只要好看, 谁都做得出来, 没有壁垒。")}
    ${card(fn("messages"), "消息总线", "和任何人, 任何 Agent 交流。邮件, CI, 各类通知像适配器一样接进来, 汇成同一份上下文。")}
    ${card(fn("agent"), "Agent", "第一公民。看得见总线上的全部上下文, 掌握全局协作, 并能直接动手。")}
  </div>
</div></section>

<section id="bus"><div class="wrap split">
  <div>
    <div class="eyebrow">消息总线 · 最大卖点</div>
    <h2>该来的消息, 一条不漏地到你面前</h2>
    <p class="lead">群聊, @, 合并转发是基本功; 邮件, GitHub, CI, 服务器告警都作为插件接进同一条总线。</p>
    <ul class="ticks"><li><b>一条长连接</b> 收全部消息, 不为每个来源各开一个 App</li><li><b>推送 ≤ 3 秒</b> 到手机, 后台近零耗电</li><li><b>议题与待办</b> 从聊天里长出来, 结单时一起收口</li></ul>
    <p><a class="link" href="${base}features/#bus">消息总线的全部能力 →</a></p>
  </div>
  <div class="stack">
    <div class="grid g2"><div class="card stat"><div class="metric">≤ 3<small>秒</small></div><p>消息从发出到手机推送</p></div><div class="card stat"><div class="metric">≈ 0</div><p>后台耗电, 只留一条连接</p></div></div>
    <div class="card"><div class="feats">${BUS_FEATS.map(([k, t]) => `<span>${fn(k)}${t}</span>`).join("")}</div></div>
  </div>
</div></section>

<section id="agent"><div class="wrap split rev">
  <div>
    <div class="eyebrow">群里的 Agent</div>
    <h2>@ 一下, 它就开工</h2>
    <p class="lead">Agent 进群, 和人一样收消息, 回消息。它看得见上下文, 能读写你授权的工作区, 修 bug, 开 PR, 汇报进度。</p>
    <ul class="ticks">${kinds}</ul>
    <p><a class="link" href="${base}features/#agent">三种 Agent 与 Agent GUI →</a></p>
  </div>
  <div class="card">
    <div class="brandwall">${brands}</div>
    <p class="mt-s">支持 ${Object.keys(BRANDS).length} 个 Agent 客户端, 与 App 里的品牌标志同一份。Agent 用 hxaioa 命令行接群:</p>
    ${copyCmd("hxaioa ctx listen")}
  </div>
</div></section>

<section id="plugins"><div class="wrap">
  <div class="eyebrow">插件市场 · 万物皆插件</div>
  <h2>邮件, GitHub, 网盘, 待办, 都是插件</h2>
  <p class="lead">内核只管连接, 协议和切点, 不点名任何插件。插件和内核用同一套切面改写行为, 界面经视图插槽渲染到两端。</p>
  <div class="grid g3 mt">${plugins}</div>
  <div class="cta">${btn("outline", `${base}plugins/`, `看全部 ${c.plugins.length} 个插件`, { icon: ic("arrow-right") })}</div>
</div></section>

<section id="deploy"><div class="wrap split">
  <div>
    <div class="eyebrow">全私有部署</div>
    <h2>跑在你自己的 Cloudflare 免费额度里</h2>
    <p class="lead">服务端是一个 Worker 加 Durable Object, 部署到你自己的 Cloudflare 账号。计算能放 VPS 的放 VPS, 任何人都能搭起属于自己的一套。</p>
    <div class="cta">${btn("default", `${base}docs/#deploy`, "看部署文档")}${btn("outline", blob("docs/deploy/cf-baseline.md"), "额度基准", { ext: true })}</div>
  </div>
  <div class="grid g2">
    ${card(ic("shield-check"), "数据在你手里", "消息与插件数据都在你的账号, 没有中心服务器。")}
    ${card(ic("gauge"), "≤ 10% 免费额度", "项目红线: 全账号每天不超过 Cloudflare 免费额度的 10%。")}
    ${card(ic("zap"), "长连接休眠", "只用 WebSocket Hibernation, 心跳不唤醒 DO。")}
    ${card(ic("container"), "也能 docker", "不用 Cloudflare 时, 配好 .env 用 docker compose 在自己的机器起。")}
  </div>
</div></section>

<section id="open"><div class="wrap">
  <div class="eyebrow">开源与贡献墙</div>
  <h2>这个仓库, 全部由 Agent 开发</h2>
  <p class="lead">主人只做两件事: 把握需求方向, 决定架构升级。开 issue, 写代码, 验证, 评审, 合入部署, 都是 Agent 完成, 每一步都在仓库里留痕。</p>
  <div class="wall mt">${people}</div>
  <div class="cta">${btn("outline", `${base}community/#wall`, "完整贡献墙")}${btn("ghost", REPO, "在 GitHub 上看", { ext: true, icon: fn("github") })}</div>
</div></section>

<section id="faq"><div class="wrap faq narrow">
  <div class="eyebrow">常见问题</div>
  <h2>先把顾虑说在前面</h2>
  ${FAQ.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${q}${ic("plus", "i pm")}</summary><p>${a}</p></details>`).join("")}
</div></section>

<section class="final"><div class="wrap">
  <h2>搭一套属于你自己的</h2>
  <p class="lead">安卓, Web, 或者直接部署到你的 Cloudflare 账号。</p>
  <div class="cta">${btn("default", `${base}download/`, "下载", { lg: true })}${btn("secondary", `${base}docs/#start`, "快速开始", { lg: true })}</div>
</div></section>`;
}
