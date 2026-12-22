// 表情反应纯逻辑自测 (#999 片2): node --import tsx client/web/src/core/react-model.check.ts (不进应用包)
// 接口用假的: 成功, 失败回滚, 未登录 / 401, 空数据, 没连上
import { applyToggle, fromWire, MAX_NAMES, mineIn, REACT_WIRE, ReactionStore, whoLine, type ReactDeps, type ReactUser } from "./react-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const A: ReactUser = { id: "u1", name: "小明" };
const B: ReactUser = { id: "u2", name: "小红" };

// 切换
let l = applyToggle([], "👍", A);
ok(l.length === 1 && l[0]!.users[0]!.id === "u1", "没人贴过: 贴上一个");
l = applyToggle(l, "👍", B);
ok(l[0]!.users.length === 2, "别人再贴同一个: 人数加一");
ok(applyToggle(l, "👍", B)[0]!.users.length === 1, "再点一次: 取消自己的");
ok(applyToggle(applyToggle([], "👍", A), "👍", A).length === 0, "最后一个人取消: 这种表情整个去掉");
const frozen = Object.freeze([{ emoji: "🎉", users: [A] }]);
ok(applyToggle(frozen, "👀", A).length === 2 && frozen.length === 1, "不改原数组, 新表情排在后面");

// 空数据与脏数据
ok(fromWire(undefined).length === 0 && fromWire(null).length === 0 && fromWire({}).length === 0, "没有 reactions: 空");
ok(fromWire([{ emoji: "", users: [A] }, { emoji: "👍", users: [] }, { emoji: "❤️" }]).length === 0, "没表情或没人的丢掉");
ok(fromWire([{ emoji: "👍", users: [{ id: "u9" }, 3] }])[0]!.users[0]!.name === "u9", "名字缺了用 id 顶, 非对象丢掉");

// 谁贴了
ok(whoLine({ emoji: "👍", users: [A, B] }, "u2") === "小明, 你 贴了 👍", "自己写成 你");
const many = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, name: `人${i}` }));
ok(whoLine({ emoji: "❤️", users: many }, undefined).endsWith(`等 12 人 贴了 ❤️`) && whoLine({ emoji: "❤️", users: many }, undefined).split(", ").length === MAX_NAMES, "人多只列前几个, 写总数");
ok(mineIn({ emoji: "👍", users: [A] }, "u1") && !mineIn({ emoji: "👍", users: [A] }, undefined), "没登录时不算我贴过");
ok(REACT_WIRE.path(42) === "/api/v1/events/seq/42/reactions", "接口路径");

// 存储: 假接口
type Call = { seq: number; emoji: string; on: boolean };
function store(call: ReactDeps["call"], me: ReactUser | null = A) {
  const calls: Call[] = [];
  let pings = 0;
  const s = new ReactionStore({ call: (seq, emoji, on) => (calls.push({ seq, emoji, on }), call(seq, emoji, on)), me: () => me ?? undefined });
  s.subscribe(() => pings++);
  return { s, calls, pings: () => pings };
}

async function main(): Promise<void> {
  // 成功: 先乐观改, 服务端回来以服务端为准
  {
    const own = [{ emoji: "👍", users: [B] }];
    let release!: (v: unknown) => void;
    const t = store(() => new Promise((r) => (release = r)));
    const p = t.s.toggle(7, own, "👍");
    ok(t.s.of(7, own)[0]!.users.length === 2, "成功: 点下去立刻 +1 (乐观)");
    ok(t.calls[0]!.on === true && t.calls[0]!.emoji === "👍", "没贴过: 发 贴");
    release({ reactions: [{ emoji: "👍", users: [B, A, { id: "u3", name: "小刚" }] }] });
    ok((await p).ok, "成功: 回 ok");
    ok(t.s.of(7, own)[0]!.users.length === 3, "成功: 用服务端回的整条 (含刚好别人也贴的)");
    ok(t.pings() >= 2, "成功: 通知重画");
    const p2 = t.s.toggle(7, own, "👍");
    release({});
    await p2;
    ok(t.calls[1]!.on === false, "贴过再点: 发 取消");
  }
  // 成功但服务端没回内容: 保留乐观结果
  {
    const t = store(async () => ({}));
    await t.s.toggle(8, undefined, "🎉");
    ok(t.s.of(8, undefined)[0]?.emoji === "🎉", "回空: 留着乐观的");
  }
  // 失败: 回滚并给原因
  {
    const own = [{ emoji: "👍", users: [B] }];
    const t = store(async () => {
      throw new Error("服务端出错 (500)");
    });
    const r = await t.s.toggle(9, own, "👍");
    ok(!r.ok && r.reason.includes("500"), "失败: 回原因");
    ok(t.s.of(9, own)[0]!.users.length === 1, "失败: 回滚到点之前");
  }
  // 未登录: 不发请求
  {
    const t = store(async () => ({}), null);
    const r = await t.s.toggle(10, [], "👍");
    ok(!r.ok && r.reason.includes("登录") && t.calls.length === 0, "未登录: 不发请求, 提示登录");
  }
  // 401 无权
  {
    const t = store(async () => {
      throw Object.assign(new Error("登录已失效"), { status: 401 });
    });
    const r = await t.s.toggle(11, [], "❤️");
    ok(!r.ok && r.reason === "登录已失效" && t.s.of(11, []).length === 0, "401: 回滚, 提示登录失效");
  }
  // 没连上: 网络错, 回滚, 错误没消息时给默认话
  {
    const t = store(async () => {
      throw new Error("");
    });
    const r = await t.s.toggle(12, [], "👀");
    ok(!r.ok && r.reason === "没贴上, 稍后再试" && t.s.of(12, []).length === 0, "没连上: 回滚, 默认提示");
  }
  // 推送帧: 别人贴了
  {
    const t = store(async () => ({}));
    ok(!t.s.onFrame({ t: "ev" }), "别的帧不管");
    ok(!t.s.onFrame({ t: REACT_WIRE.frame, seq: "x" }), "seq 不对的不管");
    ok(t.s.onFrame({ t: REACT_WIRE.frame, seq: 5, reactions: [{ emoji: "😂", users: [B] }] }), "反应帧收下");
    ok(t.s.of(5, [])[0]?.emoji === "😂", "推送到了: 用推送的");
    t.s.onFrame({ t: REACT_WIRE.frame, seq: 5, reactions: [] });
    ok(t.s.of(5, [{ emoji: "😂", users: [B] }]).length === 0, "全取消了: 推送的空列表盖过消息自带的");
  }
  console.log(`react-model: ${n} 条通过`);
}

await main();
