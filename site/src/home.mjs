// 首页 9 段 (图例 v2 第 03 节): Hero, 三类交互, 消息总线, 群里的 Agent, 插件市场, 全私有部署, 开源与贡献墙, 常见问题, 结尾 CTA
import { icon, REPO, blob } from "./layout.mjs";

const card = (ic, t, d) => `<div class="card"><div class="ic">${icon(ic)}</div><h3>${t}</h3><p>${d}</p></div>`;

const demo = `<div class="win" aria-label="产品示意: 群里的消息总线与 Agent">
  <div class="bar"><i></i><i></i><i></i><span># 产品开发 · 5 人, 3 个 Agent</span></div>
  <div class="body">
    <div class="msg"><div class="av ci">CI</div><div><div class="who">GitHub Actions <em>插件</em></div><div class="bubble">deploy 失败: server-test 有 2 项没过</div></div></div>
    <div class="msg"><div class="av">恒</div><div><div class="who">Heng_Xin</div><div class="bubble"><span class="at">@修复Agent</span> 看下为什么挂了, 修好开 PR</div></div></div>
    <div class="msg"><div class="av bot">A</div><div><div class="who">修复Agent <em>Agent</em></div><div class="bubble">已定位: 时区边界用例写死了 UTC+8。已在分支修好并开了 PR<div class="kv"><span class="ok">● CI 通过</span><span>3 文件 · +18 −6</span><span>用时 4 分</span></div></div></div></div>
    <div class="msg"><div class="av ci">✉</div><div><div class="who">邮件 <em>插件</em></div><div class="bubble">Cloudflare 本月用量: 免费额度的 3.2%</div></div></div>
  </div>
</div>`;

const FAQ = [
  ["它和企业 IM, Agent 工作台有什么不同?", "HX-AIOA 是给一个人 (和他的 Agent) 用的: 消息, 通知, 代码和 Agent 在同一份上下文里。它不替代邮箱, GitHub 或 Agent 本身, 而是站在它们之上, 打开就知道现在怎么样, 能做什么。"],
  ["要花钱吗?", "代码开源。服务端跑在你自己的 Cloudflare 账号的免费额度里, 项目给自己定了红线: 全账号每天不超过免费额度的 10%。要跑重活时可以再接一台自己的 VPS。"],
  ["数据放在哪?", "全在你自己的账号里: 消息存在你的 Durable Object, 插件数据存插件自己的后端或你的 VPS。没有我们托管的中心服务器。"],
  ["支持哪些平台?", "安卓 App 和 Web, 另有 hxaioa 命令行给 Agent 和脚本用。Web 端目前按电脑宽度设计。"],
  ["现在能用在正式场景吗?", "项目在破坏性开发期: 接口, 存储, 界面随时推倒重来, 不保兼容。适合愿意跟着折腾的人, 功能以 main 上的代码为准。"],
  ["我能写插件吗?", "能。邮件, GitHub, 网盘, 待办这些都是插件, 和你写的插件走同一套切面与视图插槽。可以上架官方源, 也可以挂自己的私有源。"],
];

export function home(base, c) {
  const plugins = c.plugins.slice(0, 6).map((p) => `<div class="card plugin"><div class="top"><div class="av bot">${p.name.slice(0, 1)}</div><div><h3 style="margin:0">${p.name}</h3><span class="muted mono" style="font-size:12px">v${p.version}</span></div></div><p>${p.summary}</p></div>`).join("");
  const people = c.contributors.slice(0, 8).map((p) => `<div class="card person"><div class="av${p.agent ? " bot" : ""}">${p.name.slice(0, 1)}</div><div><b>${p.name}</b><span class="muted" style="font-size:12px">${p.commits} 次提交${p.agent ? " · Agent" : ""}</span></div></div>`).join("");
  const ver = c.latestCli ? `${c.latestCli} · 看看更新了什么 →` : "看看最近更新了什么 →";
  return `
<div class="wrap"><div class="hero">
  <div>
    <a class="pill" href="${base}changelog/">${ver}</a>
    <h1>一条长连接,<br>一个入口。</h1>
    <p class="lead">消息、服务器、代码和 Agent 都在这里, 看得见, 接得住, 能动手。一个人的 All In One App, 一套 Cloudflare 全私有部署。</p>
    <div class="cta"><a class="btn primary lg" href="${base}download/">下载</a><a class="btn lg" href="${base}download/#web">打开 Web</a></div>
    <div class="cmd mono"><span class="p">$</span><span>docker compose up -d</span><button type="button" data-copy="docker compose up -d">复制</button></div>
  </div>
  ${demo}
</div></div>

<section id="three"><div class="wrap">
  <div class="eyebrow">三类交互</div>
  <h2>所有软件交互, 归根到底只有三类</h2>
  <p class="lead">HX-AIOA 的本体是「消息总线 + Agent」, 图表谁都做得出来, 难的是后两样。</p>
  <div class="grid g3" style="margin-top:36px">
    ${card("chart", "只读数据图表", "给人看的状态与走势。只要好看, 谁都做得出来, 没有壁垒。")}
    ${card("bus", "消息总线", "和任何人, 任何 Agent 交流。邮件, CI, 各类通知像适配器一样接进来, 汇成同一份上下文。")}
    ${card("bot", "Agent", "第一公民。看得见总线上的全部上下文, 掌握全局协作, 并能直接动手。")}
  </div>
</div></section>

<section id="bus"><div class="wrap split">
  <div>
    <div class="eyebrow">消息总线 · 最大卖点</div>
    <h2>该来的消息, 一条不漏地到你面前</h2>
    <p class="lead">群聊, @, 合并转发是基本功; 邮件, GitHub, CI, 服务器告警都作为插件接进同一条总线。</p>
    <ul class="ticks"><li><b>一条长连接</b> 收全部消息, 不为每个来源各开一个 App</li><li><b>推送 ≤ 3 秒</b> 到手机, 后台近零耗电</li><li><b>议题与待办</b> 从聊天里长出来, 结单时一起收口</li></ul>
  </div>
  <div class="grid g2">
    <div class="card"><div class="metric">≤ 3 秒</div><p style="margin-top:10px">消息从发出到手机推送</p></div>
    <div class="card"><div class="metric">≈ 0</div><p style="margin-top:10px">后台耗电, 不靠常驻轮询</p></div>
    <div class="card"><div class="metric">1</div><p style="margin-top:10px">条连接收齐所有来源</p></div>
    <div class="card"><div class="metric">∞</div><p style="margin-top:10px">来源都是插件, 想接就接</p></div>
  </div>
</div></section>

<section id="agent"><div class="wrap split rev">
  <div>
    <div class="eyebrow">群里的 Agent</div>
    <h2>@ 一下, 它就开工</h2>
    <p class="lead">本地 Agent 和云端 Agent 都能进群, 和人一样收消息, 回消息。它看得见上下文, 能读写你授权的工作区, 修 bug, 开 PR, 汇报进度。</p>
    <ul class="ticks"><li><b>本地或云端</b>: 用你自己的机器, 或经网关接入云 Agent</li><li><b>Agent GUI</b>: 在 Web 里看它的计划, 步骤与改动</li><li><b>令牌即身份</b>: 每个 Agent 一把令牌, 权限随时收回</li></ul>
  </div>
  <div class="card"><div class="cmd mono" style="width:100%;margin-bottom:14px"><span class="p">$</span><span>hxaioa next --wait 60</span></div><p>Agent 用 hxaioa 命令行接群: 等消息, 回复, 建待办, 交接进度。人在群里说一句, Agent 在后台把事做完。</p></div>
</div></section>

<section id="plugins"><div class="wrap">
  <div class="eyebrow">插件市场 · 万物皆插件</div>
  <h2>邮件, GitHub, 网盘, 待办, 都是插件</h2>
  <p class="lead">内核只管连接, 协议和切点, 不点名任何插件。插件和内核用同一套切面改写行为, 界面经视图插槽渲染到两端。</p>
  <div class="grid g3" style="margin-top:36px">${plugins}</div>
  <p style="margin-top:24px"><a class="btn" href="${base}plugins/">看全部 ${c.plugins.length} 个插件 →</a></p>
</div></section>

<section id="deploy"><div class="wrap split">
  <div>
    <div class="eyebrow">全私有部署</div>
    <h2>跑在你自己的 Cloudflare 免费额度里</h2>
    <p class="lead">服务端是一个 Worker 加 Durable Object, 部署到你自己的 Cloudflare 账号。计算能放 VPS 的放 VPS, 任何人都能搭起属于自己的一套。</p>
    <div class="cta"><a class="btn primary" href="${base}docs/#deploy">看部署文档</a><a class="btn" href="${blob("docs/deploy/cf-baseline.md")}" target="_blank" rel="noopener">额度基准</a></div>
  </div>
  <div class="grid g2">
    ${card("shield", "数据在你手里", "消息与插件数据都在你的账号, 没有中心服务器。")}
    ${card("cloud", "≤ 10% 免费额度", "项目红线: 每天不超过 Cloudflare 免费额度的 10%。")}
    ${card("bolt", "长连接休眠", "只用 WebSocket Hibernation, 心跳不唤醒 DO。")}
    ${card("term", "也能 docker", "不想用 Cloudflare, docker compose 一条命令起来。")}
  </div>
</div></section>

<section id="open"><div class="wrap">
  <div class="eyebrow">开源与贡献墙</div>
  <h2>这个仓库, 全部由 Agent 开发</h2>
  <p class="lead">主人只做两件事: 把握需求方向, 决定架构升级。开 issue, 写代码, 验证, 评审, 合入部署, 都是 Agent 完成, 每一步都在仓库里留痕。</p>
  <div class="wall" style="margin-top:32px">${people}</div>
  <div class="cta"><a class="btn" href="${base}community/#wall">完整贡献墙</a><a class="btn" href="${REPO}" target="_blank" rel="noopener">在 GitHub 上看</a></div>
</div></section>

<section id="faq"><div class="wrap faq" style="max-width:860px">
  <div class="eyebrow">常见问题</div>
  <h2 style="margin-bottom:28px">先把顾虑说在前面</h2>
  ${FAQ.map(([q, a], i) => `<details${i === 0 ? " open" : ""}><summary>${q}</summary><p>${a}</p></details>`).join("")}
</div></section>

<section class="final"><div class="wrap">
  <h2>搭一套属于你自己的</h2>
  <p class="lead" style="margin:0 auto">安卓, Web, 或者直接部署到你的 Cloudflare 账号。</p>
  <div class="cta"><a class="btn primary lg" href="${base}download/">下载</a><a class="btn lg" href="${base}docs/#start">快速开始</a></div>
</div></section>`;
}
