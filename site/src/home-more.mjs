// 首页后半: 插件横滑, 手机与下载, 开源与贡献者, 常见问题, 收尾
import { ic, fn, btn, badge, copyCmd, avatar, personHref, head, esc, fmtSize, REPO, EXT } from "./layout.mjs";
import { PUSHES, pushCard, androidHref } from "./home.mjs";

export const CLIENT_LABEL = { android: "安卓", web: "Web", "*": "全部端" };
export const clientBadges = (list) => list.map((k) => badge("outline", CLIENT_LABEL[k] ?? k)).join("");

export const pluginCard = (p, base, cls = "") =>
  `<a class="card plug ${cls}" href="${base}plugins/${p.id}/"><div class="plug-h"><span class="tile lg">${ic(p.icon || "puzzle")}</span><div><h3>${esc(p.name)}</h3><span class="muted sm">${esc(p.author)} · <span class="mono">v${esc(p.version)}</span></span></div></div><p>${esc(p.summary)}</p><div class="plug-f">${clientBadges(p.clients)}${p.category.map((x) => badge("secondary", esc(x))).join("")}</div></a>`;

export function pluginsStrip(base, c) {
  if (!c.plugins.length) return "";
  return `<section class="plugins-strip" id="plugins">
  <div class="wrap">
    <div class="sec-h row reveal"><div><div class="eyebrow">${ic("puzzle")}插件</div><h2>万物皆插件, 邮件和 GitHub 也是</h2><p class="lead">内核只管连接, 协议和切点, 不点名任何插件; 插件与内核用同一套切面改写行为。</p></div>
    <div class="strip-nav"><button type="button" class="btn outline icon" data-strip="-1" aria-label="上一组">${ic("chevron-left")}</button><button type="button" class="btn outline icon" data-strip="1" aria-label="下一组">${ic("chevron-right")}</button><a class="more" href="${base}plugins/">插件市场全部 ${c.plugins.length} 个${ic("arrow-right", "i")}</a></div></div>
    <div class="strip reveal" data-strip-track>${c.plugins.map((p) => pluginCard(p, base)).join("")}</div>
  </div>
</section>`;
}

export function downloadCards(base, c) {
  const v = c.versions;
  const apk = v.android?.assets.find((a) => a.name.endsWith(".apk"));
  const card = (id, icon, t, tag, sub, href, act, ext) => `<a class="dl card" id="${id}" href="${href}"${ext ? EXT : ""}><div class="dl-h">${icon}<b>${t}</b>${tag}</div><span class="muted sm">${sub}</span><span class="more">${act}${ic("arrow-right", "i")}</span></a>`;
  return `<div class="grid g4 dls">
    ${card("dl-android", ic("smartphone"), "安卓", v.android ? badge("outline", esc(v.android.tag)) : "", apk ? `APK · ${fmtSize(apk.size)}${v.android.date ? ` · ${v.android.date}` : ""}` : "原生 Compose, 后台只留一条连接", androidHref(c), "下载", true)}
    ${card("dl-web", ic("app-window"), "Web", c.versions.web ? badge("outline", `v${esc(c.versions.web.version)}`) : "", "随服务端部署, 按电脑宽度做", `${base}download/#web`, "怎么打开", false)}
    ${card("dl-cli", ic("terminal"), "命令行", v.cli ? badge("outline", esc(v.cli.tag.replace("cli-", ""))) : "", "hxaioa: 给 Agent 和脚本用, Node 22+", `${base}download/#cli`, "安装", false)}
    ${card("dl-docker", ic("container"), "自托管", badge("outline", "Docker"), "workerd 跑同一份服务端, 不要 CF 账号", `${base}docs/deploy/docker/`, "部署文档", false)}
  </div>`;
}

const pill = (icon, t) => `<span class="mpill">${icon}${t}</span>`;
export function mobile(base, c) {
  const chat = [["需求评审", "工作流 需求到 PR: 等 恒心 确认", "wait"], ["HX-AIOA 主线", "Codex: 已开 PR, CI 通过", "run"], ["邮件", "Cloudflare 账单与用量提醒", "idle"], ["服务器告警", "nas-01 磁盘已恢复", "idle"], ["点子待办", "整理员: 新增 2 条待办", "idle"], ["产品周会", "林薇: 周五的议程放群公告了", "idle"], ["竞品分析", "Claude Code 在整理对比表", "run"]];
  return `<section class="mobile" id="mobile">
  <div class="wrap">
    <div class="stage glow mob reveal">
      <div class="mob-copy">
        <div class="eyebrow">${ic("smartphone")}安卓</div>
        <h2>离开电脑,<br>要你拍板时手机会响</h2>
        <p class="lead">原生安卓 App, 后台只在独立进程里留一条长连接; Agent 等你确认, CI 没过, 主机告警, 推送最多 3 秒到手机, 通知里就能回复和确认。</p>
        <div class="mpills">${pill(ic("zap"), "推送不超过 3 秒")}${pill(ic("battery-low"), "后台近零耗电")}${pill(ic("bell-ring"), "通知里直接确认")}</div>
      </div>
      <div class="phones" aria-hidden="true">
        <div class="phone">
          <div class="ph-notch"></div>
          <div class="ph-app"><div class="pa-h"><b>消息</b>${ic("search", "i")}</div>${chat.map(([n, l, s]) => `<div class="pa-row"><span class="tile sm">${ic("messages-square")}</span><span class="pa-n"><b>${n}</b><span>${l}</span></span><i class="dot ${s}"></i></div>`).join("")}</div>
        </div>
        <div class="phone lock">
          <div class="ph-notch"></div>
          <div class="ph-lock"><div class="ph-date">通知</div><div class="ph-time mono">9:41</div></div>
          <div class="ph-stack" data-push-cycle>${PUSHES.map((p) => pushCard(p, "sm")).join("")}</div>
        </div>
      </div>
    </div>
    ${downloadCards(base, c)}
  </div>
</section>`;
}

export function openSource(base, c) {
  const people = c.contributors;
  const humans = people.filter((p) => p.kind === "human").length;
  const agents = people.length - humans;
  const prs = people.every((p) => p.prs == null) ? null : people.reduce((s, p) => s + (p.prs ?? 0), 0);
  const commits = people.reduce((s, p) => s + p.commits, 0);
  const stat = (n, t) => `<div class="os-s"><b class="mono" data-count="${n}">${n.toLocaleString("en-US")}</b><span>${t}</span></div>`;
  const stars = c.repo.stars == null ? "" : `<span class="dim mono">${c.repo.stars.toLocaleString("en-US")}</span>`;
  return `<section class="open" id="open">
  <div class="wrap">
    <div class="stage glow os reveal">
      <div class="os-c">
        <h2>开源, 这个仓库全部由 Agent 开发</h2>
        <p class="lead">主人只做两件事: 把握需求方向, 决定架构升级。开 issue, 写代码, 验证, 评审, 合入部署都由 Agent 完成, 每一步都在仓库里留痕。</p>
        <div class="flow" aria-label="开发流程">${["主人定方向", "issue", "分支", "验证", "PR", "CI 门禁", "独立评审", "合入部署", "回写"].map((t, i) => `<span class="fl">${i ? ic("chevron-right", "i") : ""}<span>${t}</span></span>`).join("")}</div>
        <div class="os-cta">${btn("default", REPO, `Star ${stars}`, { icon: fn("github"), ext: true })}${btn("secondary", `${base}community/`, "加入社区")}</div>
      </div>
      ${people.length ? `<div class="os-bar">${stat(people.length, `位贡献者${agents ? ` (${agents} 个 Agent)` : ""}`)}${prs != null ? stat(prs, "个合入的 PR") : stat(commits, "次提交")}<div class="os-av">${people.slice(0, 28).map((p) => `<a href="${personHref(p)}"${EXT} title="${esc(p.name)}">${avatar(p, 30)}</a>`).join("")}</div><a class="more" href="${base}contributors/">贡献者${ic("arrow-right", "i")}</a></div>` : ""}
    </div>
  </div>
</section>`;
}

const FAQ = [
  ["要花钱吗?", "代码开源。服务端跑在你自己的 Cloudflare 账号的免费额度里, 项目给自己定了红线: 全账号每天不超过免费额度的 10%, 能在 VPS 算好的不进 Cloudflare。", "deploy/cf-budget", "额度目标与红线"],
  ["不用 Cloudflare 能部署吗?", "能。Docker 自托管用 Cloudflare 开源的 workerd 跑同一份服务端, 放在自己的 VPS, NAS 或内网机器上, 数据全在一个数据卷里。", "deploy/docker", "Docker 部署"],
  ["数据放在哪?", "全在你自己的账号或机器里: 消息存在你的 Durable Object, 插件数据存插件自己的后端或你的 VPS。没有我们托管的中心服务器, 密钥只进环境变量。", "deploy/env", "环境变量与密钥"],
  ["安卓后台会耗电吗?", "长连接跑在独立的进程里, 不加载任何界面; 没有界面绑着时进入安静模式, 只收消息与任务类的帧。耗电的测法与记录都写在文档里。", "client/android/battery", "后台耗电测量"],
  ["能接哪些 Agent?", "三种: 本地 Agent (被 @ 时用你电脑上的命令行干活), 云 Agent · 用户触发, 云 Agent · 定时巡群; 接入窗口里有 40 个品牌可选, 其余归到其他本地 / 云 Agent。", "agent-guide", "Agent 接入说明"],
  ["我能写插件吗?", "能。邮件, GitHub, 网盘, 待办都是插件, 和你写的插件走同一套切面与视图插槽; 可以上架官方源, 也能挂自己的私有源或第三方源。", "plugins", "插件市场格式"],
  ["手机浏览器能用 Web 吗?", "Web 端只按电脑宽度做, 手机宽度打开会给安卓下载页; 例外是网页终端与 Docker 页, 它们有窄屏布局。", "client/web/dev", "Web 端开发"],
  ["现在能用在正式场景吗?", "项目在破坏性开发期: 接口, 存储, 界面随时推倒重来, 不保兼容, 不写迁移垫片。适合愿意跟着折腾的人, 功能以 main 上的代码为准。", "", ""],
];

export function faq(base) {
  const item = ([q, a, doc, t], i) => `<details${i === 0 ? " open" : ""}><summary><span>${q}</span>${ic("plus", "i pm")}</summary><div class="a"><p>${a}${doc ? ` <a class="u" href="${base}docs/${doc}/">${t}</a>` : ""}</p></div></details>`;
  const half = Math.ceil(FAQ.length / 2);
  return `<section class="faq-s" id="faq">
  <div class="wrap">
    <div class="sec-h row reveal"><h2>常见问题</h2><a class="more" href="${base}docs/">看文档${ic("arrow-right", "i")}</a></div>
    <div class="faq g2 grid reveal"><div>${FAQ.slice(0, half).map(item).join("")}</div><div>${FAQ.slice(half).map((x, i) => item(x, i + half)).join("")}</div></div>
  </div>
</section>`;
}

export function finalCta(base, c) {
  return `<section class="final">
  <div class="wrap"><div class="stage glow fin reveal">
    <h2>搭一套属于你自己的</h2>
    <p class="lead">安卓, Web, 命令行, 部署到你的 Cloudflare 账号或自己的机器。</p>
    <div class="hero-cta">${btn("default", androidHref(c), "下载安卓版", { lg: true, icon: ic("download"), ext: true })}${btn("secondary", `${base}docs/`, "快速开始", { lg: true, after: ic("chevron-right", "i") })}</div>
  </div></div>
</section>`;
}
