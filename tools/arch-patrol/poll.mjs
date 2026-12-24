// 巡检项 1 与 3 的轮询点: CLI 等待类与回退, Web 定时重取 (带间隔), 安卓粗计, 插件 everySec, 服务端盯上游的闹钟
import { loc, numConsts } from "./repo.mjs";

// setInterval 回调只重画时钟 (setNow(Date.now())) 或发心跳, 不是网络轮询
const CLOCK = /set\w*\(\s*Date\.now\(\)\s*\)|\bbeat\b|send\("ping"\)|\bworking\(|CLOSING|closing\b/;
// 回调里看得出在取数: 调接口, 重读, 拉取
const NET = /\b(?:api|fetch|call|load\w*|reload|read|pull|tick|sweep|poll|ask|refresh|ref\.current)\b\s*[<(]|\b(?:load\w*|reload|read|pull|tick|sweep|poll|ask)\b\s*[,)]/;
// 自循环: 回调里再排下一次 (timer = setTimeout(pull, X)); const t = setTimeout(load, X) 是防抖, 不算
export const TIMEOUT_LOOP = /(?<!const\s+\w+\s*=\s*(?:window\.)?)\bsetTimeout\(\s*(?:pull|ask|load\w*|poll|fetch\w*)\s*,\s*([\w.]+)/;
const KT_DELAY = /\bdelay\((.*)$/;
const KT_POLL = /POLL|REFRESH_MS|WATCH_MS|SAFETY_|every\s*\*/;
const KT_LOCAL = /JUMP_/;
const KT_DIRS = ["client/android/app/src/main/", "client/android/app/src/pages/"];

/** setInterval 这一行与后面几行 (多行回调) 是不是在取数; 返回间隔表达式或 null。 */
export function webPollAt(lines, i, src = "") {
  const ln = lines[i];
  if (!/\bsetInterval\(/.test(ln)) {
    const m = ln.match(TIMEOUT_LOOP);
    return m ? m[1] : null;
  }
  const body = lines.slice(i, i + 6).join("\n");
  const head = body.slice(body.indexOf("setInterval("));
  const callback = ln.slice(ln.indexOf("setInterval(") + 12);
  if (CLOCK.test(ln)) return null;
  const multi = /=>\s*\{\s*$/.test(ln);
  const cb = multi ? head : callback;
  const asyncCall = [...cb.matchAll(/\b(\w+)\(/g)].some((m) => new RegExp(String.raw`\basync\s+function\s+${m[1]}\b|\b${m[1]}\s*=\s*async\b`).test(src));
  if (!NET.test(cb) && !asyncCall) return null;
  if (!multi) {
    const end = callback.match(/,\s*([^,()]+(?:\([^)]*\))?[^,()]*)\)\s*;?\s*$/);
    return end ? end[1].trim() : "?";
  }
  const indent = ln.match(/^\s*/)[0];
  for (const next of lines.slice(i + 1, i + 40)) {
    const end = next.startsWith(indent) && next.slice(indent.length).match(/^\}\s*,\s*(.+?)\)\s*;?\s*$/);
    if (end) return end[1].trim();
  }
  return "?";
}

/** delay( 后面的参数, 到配对的右括号为止。 */
const argOf = (s) => {
  let d = 0;
  for (let k = 0; k < s.length; k++) {
    if (s[k] === "(") d++;
    else if (s[k] === ")" && !d--) return s.slice(0, k).trim();
  }
  return s.trim();
};

export function pollMetrics(repo) {
  const notes = [];
  const cliFiles = repo.files("cli/src/");
  const opsFiles = repo.files("protocol/src/v1/").filter((f) => /\/ops-[\w-]+\.ts$/.test(f) && !f.endsWith("ops-def.ts"));
  if (!opsFiles.length) notes.push("poll.cliWaitOps: 没有 Agent 能力登记表 protocol/src/v1/ops-*.ts, ops 部分记 0, 只数 CLI");
  const opsPoll = repo.grep(opsFiles, /\bCOST_POLL\b/, (ln) => !/^\s*import\b/.test(ln));
  const opsPush = repo.grep(opsFiles, /\bCOST_PUSH\b/, (ln) => !/^\s*import\b/.test(ln));
  const waitDef = repo.grep(cliFiles, /\bexport\s+async\s+function\s+(waitReply)\b/);
  // waitReply 改成订阅推送 (onAsk) 后, 复用它不再算轮询, 只剩它内部的 viaPoll 回退照实计
  const pushWait = waitDef.some((d) => /\bonAsk\b/.test(repo.read(d.file)));
  const reuse = waitDef.length && !pushWait ? repo.grep(cliFiles, /\bwaitReply\(/, (ln, f) => !waitDef.some((d) => d.file === f) && !/^\s*import\b/.test(ln)) : [];
  const fallbacks = repo.grep(cliFiles, /\b(?:async\s+)?function\s+(?:viaPoll|startPolling|pollLoop)\b|\bconst\s+(?:viaPoll|startPolling|pollLoop)\s*=/);
  const cliItems = [...opsPoll.map((h) => `${loc(h)} (ops 表 wait: poll)`), ...reuse.map((h) => `${loc(h)} (复用退避轮询 waitReply)`), ...fallbacks.map((h) => `${loc(h)} (WS 失败回退轮询)`)];

  const webFiles = repo.files("client/web/src/");
  const nums = numConsts(repo, [...repo.files("protocol/src/"), ...webFiles]);
  const web = [];
  for (const f of webFiles) {
    const lines = repo.code(f).split("\n");
    const local = numConsts(repo, [f]);
    lines.forEach((_, i) => {
      const every = webPollAt(lines, i, lines.join("\n"));
      if (every == null) return;
      const names = { ...nums, ...local };
      const key = every.trim();
      const ms = /^[\w.]+$/.test(key) ? (names[key.split(".").pop()] ?? null) : null;
      const sec = /\bSECOND\b|\* SEC\b/.test(key) ? null : ms;
      web.push({ at: `${f}:${i + 1}`, every: key, ms: sec });
    });
  }
  const fast = web.filter((w) => w.ms != null && w.ms < 30_000);

  const kt = repo.grep(repo.files(KT_DIRS, /\.kt$/), KT_DELAY, (ln) => KT_POLL.test(ln.match(KT_DELAY)[1]) && !KT_LOCAL.test(ln));
  const serverFiles = repo.files("server/src/");
  const every = repo.grep(serverFiles.filter((f) => !f.startsWith("server/src/plugins/sdk/")), /\beverySec\s*:/);
  const alarms = repo.grep(serverFiles, /^\s*(?:export\s+)?const\s+(?:\w+_POLL_MS|\w+_EVERY_MS|TIMER_\w*FOLLOW\w*)\s*=/);
  const wrangler = "server/wrangler.toml";
  const crons = repo.has(wrangler) ? repo.read(wrangler).split("\n").map((l, i) => [l, i]).filter(([l]) => /^\s*crons\s*=/.test(l)) : [];
  if (!repo.has(wrangler)) notes.push("poll.serverAlarmUpstream: 没有 server/wrangler.toml, cron 不计");
  const alarmItems = [...alarms.map(loc), ...crons.map(([l, i]) => `${wrangler}:${i + 1} (${(l.match(/"[^"]+"/g) ?? []).length} 条 cron)`)];

  return {
    metrics: {
      cliWaitOps: {
        value: cliItems.length,
        how: "ops 表里 cost 用 COST_POLL 的 op, CLI 在定义文件以外复用 waitReply 退避轮询的点, CLI 里 viaPoll/startPolling 这类 WS 失败回退轮询函数; 推送等待的 op 另记 opsPush",
        opsPoll: opsPoll.length,
        opsPush: opsPush.length,
        fallbacks: fallbacks.length,
        items: cliItems,
      },
      web: {
        value: web.length,
        how: "client/web/src 去注释后: setInterval 回调在取数 (排除只重画时钟与心跳), 加 setTimeout(pull|ask|load.., 间隔) 的自循环; 间隔常量在本文件, Web 与协议里解析成毫秒",
        under30s: fast.length,
        items: web.map((w) => `${w.at} ${w.ms != null ? `${w.ms}ms` : w.every}`),
      },
      android: {
        value: kt.length,
        how: "安卓 app/src 的 main 与 pages 下 delay(...) 参数含 POLL / REFRESH_MS / WATCH_MS / SAFETY_ / every * 的行 (粗计, 排除本地等待 JUMP_)",
        items: kt.map((h) => `${loc(h)} ${argOf(h.text.match(KT_DELAY)[1])}`),
      },
      pluginEverySec: {
        value: every.length,
        how: "server/src 里 everySec: 的用法 (排除插件 SDK 自己的定义 plugins/sdk/)",
        items: every.map(loc),
      },
      serverAlarmUpstream: {
        value: alarmItems.length,
        how: "server/src 里 *_POLL_MS / *_EVERY_MS / TIMER_*FOLLOW* 常量定义, 加 wrangler.toml 的 crons 一行",
        items: alarmItems,
      },
    },
    notes,
  };
}
