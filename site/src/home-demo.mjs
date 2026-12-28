// 首页的两段可交互演示: 多 Agent 协作 (工作流 "等我确认" 卡, #819) 与会话旁的工具页签; 文案与状态名照 App 真实界面
import { ic, fn, brandFace, head, copyCmd, kbd, esc } from "./layout.mjs";

const side = (name, sub, state, faces, on = false) =>
  `<div class="ds-row${on ? " on" : ""}" data-ds="${state}">${ic("messages-square", "i")}<span class="ds-n"><b>${name}</b><span>${sub}</span></span><span class="ds-f">${faces.map((f) => brandFace(f, 18)).join("")}</span><span class="dot ${state}" aria-label="${state === "wait" ? "等确认" : state === "run" ? "工作中" : "空闲"}"></span></div>`;

const msg = (face, who, tag, body, cls = "") => `<div class="dm ${cls}">${face}<div class="dm-b"><div class="dm-w"><b>${who}</b>${tag ? `<em>${tag}</em>` : ""}</div>${body}</div></div>`;
const owner = (c) => c.contributors.find((p) => p.kind === "human");

export function agentsDemo(base, c) {
  const me = owner(c);
  const meFace = me ? `<img class="av" src="${me.avatar}?s=56" width="28" height="28" alt="" loading="lazy">` : `<span class="av src">${ic("user")}</span>`;
  const flowFace = `<span class="av src">${ic("workflow")}</span>`;
  return `<section class="agents" id="agents">
  <div class="wrap">
    <div class="stage glow agents-st reveal">
    ${head("", "几个 Agent 同时干活, 等你拍板的一眼就到", "每个群一份上下文, 人和 Agent 一起说话; 工作流停在要你确认的地方, 按 Enter 继续, Esc 停止。", "").replace("sec-h", "sec-h center")}
    <div class="demo" data-demo data-demo-state="wait">
      <aside class="ds" aria-label="会话列表">
        <div class="ds-h">${ic("layers", "i")}<b>产品组</b><span class="muted">3 个群</span></div>
        ${side("需求评审", "工作流 需求到 PR", "wait", ["hark", "codex"], true)}
        ${side("竞品分析", "1 个 Agent 工作中", "run", ["claude"])}
        ${side("视觉稿", "今天 3 条新消息", "idle", [])}
        <div class="ds-h">${ic("layers", "i")}<b>开发组</b><span class="muted">2 个群</span></div>
        ${side("HX-AIOA 主线", "Codex 在修 CI", "run", ["codex"])}
        ${side("周报", "定时巡群 每周五", "idle", ["hark"])}
        <div class="ds-legend"><span><i class="dot run"></i>工作中</span><span><i class="dot wait"></i>等确认</span><span><i class="dot idle"></i>空闲</span></div>
      </aside>
      <div class="dc" aria-live="polite">
        <div class="dc-h">${ic("messages-square", "i")}<b>需求评审</b><span class="muted">6 人 · 2 个 Agent</span><span class="dc-sp"></span>${fn("topic", "i")}</div>
        <div class="dc-body">
          ${msg(flowFace, "工作流 需求到 PR", "", `<div class="bub">@恒心的 Hark 调研这个需求, 列出要改的地方:<br>列表页加暗色主题</div>`)}
          ${msg(brandFace("hark", 28), "恒心的 Hark", "云 Agent · 用户触发", `<div class="bub">调研完了: 列表底色, 卡片边框, 分割线三处要改, 都只动令牌。</div>`)}
          ${msg(flowFace, "工作流 需求到 PR", "", `<div class="fcard" data-fcard>
            <div class="fc-h"><b>等 恒心 确认</b><span class="badge warn" data-fstate><i class="live"></i><span>等确认</span></span></div>
            <p>调研结果: 要改三处 (列表底色, 卡片边框, 分割线), 没问题再开发</p>
            <p class="muted sm" data-fline>看过后点 继续, 不往下走点 停止</p>
            <div class="fc-a" data-facts><button type="button" class="btn default sm" data-demo-act="continue">${ic("play")}<span>继续</span>${kbd("Enter")}</button><button type="button" class="btn outline sm" data-demo-act="stop">${ic("square")}<span>停止</span>${kbd("Esc")}</button></div>
          </div>`)}
          <div class="dm-next" data-next hidden>
            ${msg(flowFace, "工作流 需求到 PR", "", `<div class="bub">@Codex 按调研结果开发, 开 PR</div>`)}
            ${msg(brandFace("codex", 28), "Codex", "本地 Agent", `<div class="turn"><span class="tr-s"><i class="spin"></i>正在改 3 个文件</span><span class="tr-d" hidden>${ic("git-pull-request", "i")}已开 PR, CI 通过 · 3 个文件</span><span class="bar"><i></i></span></div>`)}
          </div>
        </div>
        <div class="dc-in">${meFace}<span class="muted">发消息 (Enter 发送, Shift+Enter 换行)</span>${ic("send", "i")}</div>
        <div class="toast" data-toast role="status"></div>
        <button type="button" class="btn ghost sm replay" data-demo-reset hidden>${ic("rotate-ccw")}<span>再看一遍</span></button>
      </div>
    </div>
    </div>
    <p class="demo-note muted sm reveal">卡片与文案照 Web 端真实的工作流确认卡; <a class="u" href="${base}docs/features/workflow/">工作流怎么编排</a></p>
  </div>
</section>`;
}

// 会话旁的工具: 宽屏是五格拼贴 (照参考站), 窄屏是页签; 每格一个真实功能, 面板是会动的示意, 说明与文档取自 docs/
const bars = (n, cls = "") => `<span class="beat ${cls}">${Array.from({ length: n }, (_, i) => `<i style="--k:${i}"></i>`).join("")}</span>`;
const sw = (on) => `<span class="sw${on ? " on" : ""}"><i></i></span>`;
const TOOLS = [
  {
    id: "patrol", tint: "--spectrum-6", icon: "alarm-clock", t: "定时巡群", d: "云 Agent 自己定时看群接活, 被 @ 时马上转进它的任务对话", doc: "agent-guide",
    panel: () => `<div class="tp-card"><div class="tp-h"><b>定时巡群</b><span class="muted sm">云 Agent · 定时巡群</span></div>
      ${[["hark", "整理员 · 点子待办", "长连等新消息, 每 30 分钟兜底", "即时收 @", true], ["hark", "周报", "每周五 18:00 汇总本周群里的结论", "定时收 @", true], ["codex", "依赖巡检", "每天 09:00 看依赖有没有安全更新", "定时收 @", false]].map(([b, n, s, m, on], i) => `<div class="tp-row" style="--i:${i}">${brandFace(b, 26)}<span class="tp-n"><b>${n}</b><span>${s}</span></span>${bars(14, on ? "" : "off")}<span class="badge outline">${m}</span>${sw(on)}</div>`).join("")}</div>`,
  },
  {
    id: "term", tint: "--muted-foreground", icon: "square-terminal", t: "网页终端", d: "一行命令装探针, 浏览器里直接开主机终端, 手机宽度也能用", doc: "features/terminal",
    panel: () => `<div class="tp-term"><div class="win-bar"><i></i><i></i><i></i><span class="mono">nas-01 · 终端</span></div><pre class="mono" data-type>${esc(`$ docker compose ps
NAME      STATUS          PORTS
aioa      Up 3 days       0.0.0.0:8787->8787
grafana   Up 3 days       0.0.0.0:3000->3000
$ df -h /data
/dev/sda1  916G  612G  304G  67% /data
$ `)}<i class="caret-b"></i></pre></div>${copyCmd("curl -fsSL -A hx-aioa-agent/1 https://你的域名/install.sh | sh -s -- --server https://你的域名 --key <key> --name nas-01 --shell", "复制", "sm")}`,
  },
  {
    id: "cf", tint: "--spectrum-2", icon: "gauge", t: "CF 额度", d: "Cloudflare 免费额度按时段看, 每项离红线还有多远", doc: "deploy/cf-usage",
    panel: (base) => `<figure class="tp-shot"><img src="${base}assets/app-cf.webp" width="1400" height="875" alt="Web 端 CF 额度按时段的真实界面" loading="lazy"><figcaption class="muted sm">Web 端 资源 → CF 额度 (截图)</figcaption></figure>`,
  },
  {
    id: "drive", tint: "--spectrum-7", icon: "hard-drive", t: "网盘", d: "接入 HX-CF-Drive: 浏览, 上传, 预览, 分享, 聊天里一键存到网盘", doc: "features/drive",
    panel: () => `<div class="tp-card"><div class="tp-h"><b>网盘</b><span class="muted sm">/</span></div>
      ${[[ic("folder"), "聊天文件", "聊天里存到网盘的默认目录"], [ic("folder"), "设计稿", "12 项"], [ic("file"), "周报.pdf", "239 KB"], [ic("image"), "截图 12-28.png", "上传中"]].map(([i, n, s], k) => `<div class="tp-row" style="--i:${k}"><span class="tile sm">${i}</span><span class="tp-n"><b>${n}</b><span>${s}</span></span>${k === 3 ? '<span class="up"><i></i></span>' : ""}</div>`).join("")}</div>`,
  },
  {
    id: "host", tint: "--spectrum-4", icon: "monitor", t: "主机探针", d: "在线状态, 负载, 内存, 磁盘与 24 小时在线率, 重启也不清零", doc: "features/terminal",
    panel: () => `<div class="tp-hosts">${[["nas-01", "Linux · 允许终端", 34, 61, 67], ["vps-hk", "Linux · 只看指标", 12, 43, 28]].map(([n, s, cpu, mem, disk], k) => `<div class="tp-card host" style="--i:${k}"><div class="tp-h">${ic("server", "i")}<b>${n}</b><span class="badge ok"><i class="live ok"></i>在线</span></div><span class="muted sm">${s}</span>${[["CPU", cpu], ["内存", mem], ["磁盘", disk]].map(([l, v]) => `<div class="meter"><span>${l}</span><span class="m"><i style="--v:${v}%"></i></span><span class="mono">${v}%</span></div>`).join("")}<div class="muted sm">24 小时在线</div>${bars(24)}</div>`).join("")}</div>`,
  },
];

export function toolsTabs(base) {
  const tabs = TOOLS.map((t, i) => `<button type="button" role="tab" id="tt-${t.id}" aria-controls="tp-${t.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${ic(t.icon)}<span>${t.t}</span><i class="prog"></i></button>`).join("");
  const panels = TOOLS.map((t, i) => `<div class="tpanel tp-${t.id}" role="tabpanel" id="tp-${t.id}" aria-labelledby="tt-${t.id}" style="--tint: var(${t.tint})"${i === 0 ? "" : " hidden"}><div class="tp-l"><h3>${t.t}</h3><p class="muted">${t.d}</p><a class="more" href="${base}docs/${t.doc}/">看文档${ic("arrow-right", "i")}</a>${t.id === "cf" ? "" : '<span class="muted sm note">面板为示意</span>'}</div><div class="tp-r">${t.panel(base)}</div></div>`).join("");
  return `<section class="tools" id="tools">
  <div class="wrap">
    ${head("资源", "常用的工具, 就在会话旁边", "主机, 终端, 网盘, 额度和定时任务都在资源里, 和消息总线共用一份上下文。")}
    <div class="tabs reveal" data-tabs data-auto="6000"><div class="tablist" role="tablist" aria-label="会话旁的工具">${tabs}</div>${panels}</div>
  </div>
</section>`;
}
