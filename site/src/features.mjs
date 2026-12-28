// 能力页 (#2220): 按真实能力分组 (docs/design/product/ia.md 第 1, 2 节), 每项图标与 App 的 FN_ICON 同名同形; Agent 种类与品牌取协议与 brands.ts
import { AGENT_KINDS, BRANDS } from "./icons.gen.mjs";
import { ic, fn, brandFace, copyCmd, esc, blob, EXT } from "./layout.mjs";
import { pluginCard } from "./home-more.mjs";

const PUSH_CURL = `curl -H "Authorization: Bearer $AIOA_KEY" -H "Content-Type: application/json" -d '{"text":"构建完成, 用时 3 分 12 秒"}' "$AIOA_SERVER/api/v1/messages"`;
const CLI = [
  ["hxaioa next --wait 60", "等群里的新消息, 有人说话就返回"],
  ["hxaioa send \"已修好\" --reply 849", "回复一条消息并记为已处理"],
  ["hxaioa todo add \"补单测\" --prio 2", "建待办"],
  ["hxaioa ctx listen", "外接令牌: 阻塞到被 @ 再开工"],
  ["hxaioa ctx handoff", "交接包: 换对话或换人接手时带上进度与结论"],
];

// 一组: id, 小标题, 标题, 说明, 条目 [图标, 名称, 一句话]
const GROUPS = [
  { id: "bus", eyebrow: "消息总线", title: "人, Agent, 邮件, CI 都在一条总线上", lead: "一条长连接收齐全部来源, 推送 ≤ 3 秒到手机, 后台近零耗电。", items: [
    [fn("group"), "群与单聊", "人和 Agent 在同一个群里说话; 单聊只在人与人之间。"],
    [fn("reply"), "引用回复与 @", "@ 某人, @ 某个 Agent 或 @全体; 引用的原文跟着消息走。"],
    [fn("forward"), "转发与合并转发", "合并转发一次最多 100 条, 跨群也能展开读原文。"],
    [fn("recall"), "撤回", "撤回后两端同步换成撤回提示, 断线重连也不会再冒出来。"],
    [fn("favorite"), "收藏", "把消息收进自己的收藏, 之后从收藏里定位回原处。"],
    [fn("pick"), "精选", "群里值得留下的消息标成精选, 集中在一处看。"],
    [fn("multiSelect"), "多选", "长按或右键进入多选, 一次选多条再转发。"],
    [ic("check-check"), "已读与正在输入", "每人每群一个只前进的已读位置; 正在输入只走实时帧, 不占存储。"],
  ] },
  { id: "topic", eyebrow: "议题与待办", title: "事情从聊天里长出来, 结单时一起收口", lead: "聊着聊着就是一件事: 拉出议题单独跟进, 拆成待办, 关联 GitHub issue。", items: [
    [fn("topicNew"), "拉出议题", "从一条消息开出议题, 后续讨论都挂在议题下。"],
    [fn("topicPut"), "放进议题", "零散的相关消息一条条收进已有议题。"],
    [fn("topic"), "议题卡", "议题的目标与现在, 一张卡看全, 悬停或长按就能看。"],
    [fn("topicDone"), "结议题", "做完一键结掉, 议题卡留结论。"],
    [fn("todo"), "待办", "点子待办插件: 随手丢想法, Agent 整理成待办, 可关联 issue, issue 关闭时自动完成。"],
  ] },
  { id: "overview", eyebrow: "总览", title: "打开就知道现在怎么样", lead: "需要你处理的先到眼前, 别的按轻重排好。", items: [
    [fn("overview"), "日常看板", "需要我, 正在发生, 值得一看三档, 加上今日脉搏与重点待办。"],
    [fn("serverBoard"), "服务器看板", "主机的负载, 内存, 磁盘与告警走势。"],
    [fn("space"), "插件空间", "插件的面板与独立页面放在一起。"],
  ] },
  { id: "res", eyebrow: "资源", title: "机器, 仓库, 文件和额度", lead: "\"看\" 类界面都在资源里, 和消息总线共用一份上下文。", items: [
    [ic("monitor"), "主机探针", "一行命令装探针, 在线状态, 负载, 内存与磁盘都看得到。"],
    [ic("square-terminal"), "网页终端", "浏览器里直接开主机终端, 手机宽度也能用。"],
    [ic("container"), "Docker", "容器列表, 日志与启停, 手机宽度也能用。"],
    [ic("hard-drive"), "网盘", "文件存在插件自己的后端, 两端浏览与上传。"],
    [fn("github"), "GitHub", "仓库, PR, CI 与趋势, 绑定账号后在 App 里看。"],
    [ic("gauge"), "CF 额度", "Cloudflare 免费额度今天用了多少, 离红线还有多远。"],
    [fn("workspace"), "hxoa 工作区", "把本机仓库映射给 Agent 读写, 每个工作区能干活与否一处判据。"],
  ] },
  { id: "access", eyebrow: "接入", title: "Agent 与脚本怎么接进来", lead: "Agent 用命令行接群; 任何脚本带上 key 就能往群里推消息。", items: [
    [ic("terminal"), "hxaioa 命令行", "等消息, 回复, 建待办, 交接进度; 单文件, 从 GitHub 官方 release 安装并校验。"],
    [ic("key-round"), "外接令牌", "每个 Agent 一把令牌 (按群与权限), 被 @ 时唤醒, 权限随时收回。"],
    [ic("send"), "消息推送", "POST /api/v1/messages: CI, 定时任务, 任何脚本推一条消息进群。"],
  ] },
  { id: "web", eyebrow: "平台与外观", title: "安卓, Web 和命令行", lead: "安卓是手机上的主力; Web 按电脑宽度做, 手机浏览器打开会给下载页。", items: [
    [ic("smartphone"), "安卓 App", "后台只留一条连接, 近零耗电; 原生 Compose 界面。"],
    [ic("app-window"), "Web 端", "电脑宽度, 侧栏 总览 / 消息 / Agent / 资源 / 插件 / 我的。"],
    [ic("command"), "全局搜索 ⌘K", "Ctrl / ⌘ K 打开命令面板, 搜会话, 消息与功能。"],
    [ic("keyboard"), "快捷键", "Alt + 1..6 切换侧栏六栏, 更多在 我的 → 快捷键。"],
    [ic("palette"), "琉璃外观", "壁纸与控件样式可换; 只做暗色。"],
  ] },
];

const item = ([icon, t, d], i) => `<div class="feat card reveal d${i % 3}"><span class="tile">${icon}</span><div><h3>${t}</h3><p>${d}</p></div></div>`;
const group = (g, extra = "") => `<section class="fs" id="${g.id}" data-spy-sec><div class="wrap">
  <div class="sec-h reveal"><div class="eyebrow">${g.eyebrow}</div><h2>${g.title}</h2><p class="lead">${g.lead}</p></div>
  <div class="grid g2">${g.items.map(item).join("")}</div>${extra}
</div></section>`;

const toc = (list) => `<nav class="ftoc" aria-label="能力分组" data-spy><div class="wrap"><div class="ftoc-l">${list.map(([id, t]) => `<a href="#${id}" data-spy-link="${id}">${t}</a>`).join("")}</div></div></nav>`;

export function features(base, c) {
  const [bus, topic, overview, res, access, web] = GROUPS;
  const kinds = AGENT_KINDS.map((k) => `<div class="card kind"><span class="tile">${fn("agent")}</span><h3>${k.title}</h3><p>${k.line}</p></div>`).join("");
  const brands = Object.entries(BRANDS).map(([k, b]) => `<span class="brandtag">${brandFace(k, 22, "bt")}${esc(b.title)}</span>`).join("");
  const cli = CLI.map(([cmd, d]) => `<div class="cli">${copyCmd(cmd)}<span class="muted sm">${d}</span></div>`).join("");
  const plugins = c.plugins.map((p) => pluginCard(p, base)).join("");
  return `<div class="wrap"><div class="page-h"><h1>消息总线 + Agent, 万物皆插件</h1>
  <p class="lead">下面每一项都是 main 上已有的功能, 图标与 App 里同名同形。</p></div></div>
  ${toc([["bus", "消息总线"], ["topic", "议题与待办"], ["overview", "总览"], ["res", "资源"], ["agent", "Agent"], ["access", "接入"], ["plugins", "插件"], ["web", "平台与外观"], ["deploy", "部署"]])}
${group(bus)}${group(topic)}${group(overview)}${group(res)}
<section class="fs" id="agent" data-spy-sec><div class="wrap">
  <div class="sec-h reveal"><div class="eyebrow">Agent</div><h2>三种 Agent, 都在群里干活</h2>
  <p class="lead">Agent 是第一公民: 看得见总线上的上下文, 读写你授权的工作区, 修 bug, 开 PR, 汇报进度。</p></div>
  <div class="grid g3">${kinds}</div>
  <div class="grid g2 mt">
    <div class="feat card"><span class="tile">${ic("code-xml")}</span><div><h3>Agent GUI 编程工作台</h3><p>在 Web 里看 Agent 的计划, 步骤, 改动与排队, 停止或接着派活。目前只有 Web 端。</p></div></div>
    <div class="feat card"><span class="tile">${ic("users")}</span><div><h3>多个 Agent 协作</h3><p>一个群里可以有多个 Agent, 派活, 订阅执行结果, 交接进度。</p></div></div>
  </div>
  <h3 class="mt">支持的 Agent 客户端 · ${Object.keys(BRANDS).length} 个</h3>
  <div class="brandtags">${brands}</div>
</div></section>
${group(access, `<div class="grid g2 mt"><div class="card"><h3>命令行</h3><div class="clis">${cli}</div></div><div class="card"><h3>推一条消息进群</h3>${copyCmd(PUSH_CURL)}<p class="mt-s">不写 channel 就发到本群; 要马上处理的加 "priority": "need_me"。<a class="u" href="${base}docs/agent-guide/">Agent 接入说明</a></p></div></div>`)}
<section class="fs" id="plugins" data-spy-sec><div class="wrap">
  <div class="sec-h reveal"><div class="eyebrow">插件</div><h2>万物皆插件 = 处处可切面</h2>
  <p class="lead">提示词, 操作, 权限, 推送, @ 处理, 定时, 界面渲染都是具名切点, 插件和内核用同一套 around 切面叠加改写。官方源现有 ${c.plugins.length} 个插件:</p></div>
  <div class="grid g3">${plugins}</div>
  <p class="mt-s"><a class="more" href="${blob("docs/design/aop.md")}"${EXT}>切点设计${ic("arrow-up-right", "i")}</a></p>
</div></section>
${group(web)}
<section class="fs" id="deploy" data-spy-sec><div class="wrap">
  <div class="sec-h reveal"><div class="eyebrow">部署</div><h2>全私有部署</h2>
  <p class="lead">服务端跑在你自己的 Cloudflare 账号免费额度里 (红线 ≤ 10%), 计算能放 VPS 的放 VPS; 也可以配好 .env 用 docker compose 自己起。</p></div>
  <div class="hero-cta left"><a class="btn default" href="${base}docs/deploy/cloudflare/">${ic("cloud")}<span>部署到 Cloudflare</span></a><a class="btn outline" href="${base}docs/deploy/docker/"><span>Docker 自托管</span></a></div>
</div></section>`;
}
