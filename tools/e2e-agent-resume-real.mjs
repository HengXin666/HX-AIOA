// 真机回归 (#126): 对本机真实 Agent 新建会话, 结束进程 (等同探针重启), 再恢复并追问, 回答要记得上一轮
// 用法: node tools/e2e-agent-resume-real.mjs [实例 id ...]   (缺省 claude codex; 模型: AIOA_E2E_MODEL=<模型>)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { M, U } from "./probe-agent-const.mjs";
import { Session } from "./probe-agent-session.mjs";
import { agentHome } from "./probe-agent-store.mjs";

const TURN_MS = 180_000;
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["claude", "codex"];
const insts = JSON.parse(fs.readFileSync(path.join(agentHome(), "instances.json"), "utf8"));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agui-resume-"));
let fail = 0;

function open(inst, info) {
  const said = [];
  const log = { append: (dir, m) => (m.params?.update?.sessionUpdate === U.message && said.push(m.params.update.content?.text ?? ""), { m }), markTurn() {}, toolContent() {}, remove() {} };
  const core = { record() {}, info() {}, store: { calib: {}, rules: [] }, host: os.hostname(), opts: null, stats() {}, calib() {}, permReq() {} };
  return { s: new Session(core, info, log), said };
}

async function ask(s, said, text) {
  said.length = 0;
  const done = new Promise((r) => {
    const end = s.endTurn.bind(s);
    s.endTurn = (res, err) => (end(res, err), r(err ? `错误: ${err.message}` : said.join("")));
  });
  s.fromClient({ push() {} }, { jsonrpc: "2.0", id: 1, method: M.prompt, params: { prompt: [{ type: "text", text }] } });
  return Promise.race([done, new Promise((r) => setTimeout(() => r("超时"), TURN_MS))]);
}

for (const id of ids) {
  const inst = insts.find((x) => x.id === id);
  if (!inst) {
    console.log(`跳过: 没有实例 ${id}`);
    continue;
  }
  const word = `蓝鲸${Math.floor(Math.random() * 900 + 100)}`;
  const info = { id: `e2e-${id}`, instance: id, cwd, titleAuto: false };
  try {
    const a = open(inst, info);
    await a.s.start(inst, { model: process.env.AIOA_E2E_MODEL });
    const r1 = await ask(a.s, a.said, `记住口令: ${word}。只回复 好`);
    a.s.close();
    const b = open(inst, { ...info, state: "closed" });
    await b.s.start(inst, { resume: true, model: info.model });
    const r2 = await ask(b.s, b.said, "刚才的口令是什么? 只回复口令");
    b.s.close();
    const ok = r2.includes(word);
    if (!ok) fail++;
    console.log(`${ok ? "通过" : "失败"}: ${inst.name} 恢复后追问 (sid ${info.acpSid}, 模型 ${info.model ?? "缺省"}) 第一轮=${JSON.stringify(r1.slice(-40))} 追问=${JSON.stringify(r2.slice(-80))}`);
  } catch (e) {
    fail++;
    console.log(`失败: ${inst.name} ${e.message}`);
  }
}
fs.rmSync(cwd, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
