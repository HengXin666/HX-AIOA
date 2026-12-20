// 群聊右栏与群信息页自测: node --import tsx client/web/src/ui/chat/info/model.check.ts (不进应用包)
import type { MappedAgent } from "@hx-aioa/protocol";
import { LEGACY, actBlocked, addPending, dropPending, liveAgents, offlineNote, phaseText, canEditFace, canEditMapping, dispatchLine, inheritLine, outsideCount, outsideLine, ownerGoneNote, planText, sessionText, settlePending, stateLabel, workspaceActs, workspaceValue, workspaceView, bindTitle, onlineState, isGroupChat, dangerItems, memberActs, filesOf, photosOf, infoBack, infoPath, infoRows, noticeSummary, pageAllowed, parseInfo, placeVisible, railSlots, settingItems, type ChatRole, type InfoWho } from "./model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const base: InfoWho = { accountOwner: false, dm: false, room: true, mail: false, memo: false, canNotify: true, hasAgents: false, signedIn: true };
const owner: InfoWho = { ...base, accountOwner: true, role: "owner" };
const admin: InfoWho = { ...base, role: "admin" };
const member: InfoWho = { ...base, role: "member" };
const dm: InfoWho = { ...base, dm: true, room: false };
const memo: InfoWho = { ...owner, room: false, memo: true, canNotify: false };

// 地址
ok(parseInfo(["1105"]) === null, "会话本身不是群信息页");
ok(parseInfo(["1105", "todo"]) === null, "待办不是群信息页");
ok(parseInfo(["1105", "info"])?.page === null, "群信息页");
ok(parseInfo(["1105", "info", "settings"])?.page === "settings", "子页");
ok(parseInfo(["1105", "info", "nope"])?.page === null, "认不得的子页回群信息页");
ok(infoPath("1105", "files").join("/") === "1105/info/files", "子页路径");
ok(infoBack("1105", "files").join("/") === "1105/info", "子页返回群信息页");
ok(infoBack("1105", null).join("/") === "1105", "群信息页返回会话");

// 右栏只放成员用得到的, 不放设置
ok(railSlots(member).join() === "head,members,notice,files", "群聊右栏: 群头像, 成员, 群公告, 群文件");
ok(railSlots(owner).join() === "head,members,notice,files", "群主看到的右栏也没有设置");
ok(railSlots(dm).join() === "peer,files", "单聊右栏: 对方一行与文件");
const solo: InfoWho = { ...owner, room: false };
ok(railSlots(solo).join() === "head,notice,files" && canEditFace(solo) && isGroupChat(solo), "只有自己的群: 右栏有群头像, 能换头像, 能接入 Agent (#567)");
ok(!isGroupChat(dm) && !isGroupChat(memo) && !canEditFace(dm), "单聊与备忘没有接入 Agent, 单聊不能换群头像");

// 行与子页的可见性
// #591: 群里的 Agent 合成一行一个子页, 定时巡群与外接令牌的都在里面, 成员也能看谁在读
ok(infoRows(member).includes("agents") && infoRows(owner).includes("agents") && !infoRows(member).includes("ext" as never), "群里的 Agent 只有一行, 人人能看");
ok(!infoRows(dm).includes("agents") && !infoRows(dm).includes("profile"), "单聊没有 Agent 与群资料");
ok(!infoRows(memo).includes("invite"), "备忘不能邀请");
ok(infoRows({ ...owner, mail: true }).includes("mail") && !infoRows(owner).includes("mail") && !infoRows({ ...member, mail: true }).includes("mail"), "邮件设置只在邮件会话, 只给主人");
ok(pageAllowed(member, "agents") && !pageAllowed(dm, "agents"), "成员能打开 agents 子页, 单聊打开回聊天信息");
ok(!infoRows(member).includes("settings") && !pageAllowed(member, "settings"), "普通成员没有群管理");
ok(infoRows(member).includes("notify") && infoRows(member).includes("pinned"), "提醒与置顶在群信息页就地改, 人人都有");
ok(!infoRows(memo).includes("notify"), "备忘没有提醒");
ok(!(infoRows(member) as string[]).includes("favorites"), "收藏不在群信息页 (在会话列表页头)");

// 群管理按旧右栏的权限, 只给群主与管理员
ok(settingItems(member).length === 0, "成员: 没有群管理项");
ok(settingItems(admin).join() === "listening,typing", "管理员: 两项显示开关");
ok(settingItems(owner).join() === "digest,listening,typing,feed,ctx,scopeRead", "主人全部");
ok(!settingItems(memo).includes("ctx"), "备忘没有本地 Agent 读取");
ok(dangerItems(owner).join() === "clear,delete" && dangerItems(memo).join() === "clear", "主人清空与删群, 备忘只能清空");
ok(dangerItems(member).join() === "leave" && dangerItems(dm).length === 0, "成员退群, 单聊没有危险操作");

// 成员管理: 群主设 / 取消管理员并能移出所有人, 管理员只能移出普通成员, 成员什么都没有
const t = (role: ChatRole, self = false) => ({ role, self });
ok(memberActs(owner, t("member")).join() === "admin,kick" && memberActs(owner, t("admin")).join() === "unadmin,kick", "群主: 设 / 取消管理员, 移出");
ok(memberActs({ ...base, accountOwner: true }, t("member")).join() === "admin,kick", "主账号算群主");
ok(memberActs(admin, t("member")).join() === "kick" && memberActs(admin, t("admin")).length === 0, "管理员只能移出成员");
ok(memberActs(member, t("member")).length === 0, "成员没有菜单");
ok(memberActs(owner, t("owner")).length === 0 && memberActs(owner, t("admin", true)).length === 0, "群主与自己都不能动");
ok(memberActs(dm, t("member")).length === 0, "单聊没有成员管理");

// 旧右栏的每一项, 旧代码给谁看, 新位置就还给谁看
const roles: (ChatRole | undefined)[] = [undefined, "member", "admin", "owner"];
const flags = [true, false];
let combos = 0;
for (const role of roles)
  for (const accountOwner of flags)
    for (const dmFlag of flags)
      for (const mail of flags)
        for (const memoFlag of flags)
          for (const canNotify of flags)
            for (const hasAgents of flags)
              for (const signedIn of flags)
                for (const mapped of flags) {
                const w: InfoWho = { accountOwner, role, dm: dmFlag, room: !dmFlag && !memoFlag, mail, memo: memoFlag, canNotify, hasAgents, signedIn, mapped };
                combos++;
                for (const l of LEGACY) if (l.was(w)) ok(placeVisible(w, l.at), `${l.item} 对 ${JSON.stringify(w)} 仍能找到`);
              }
ok(combos === 1024, "身份组合全部跑过");

// 工作区 (#612 P5): 有映射人人看得到, 没有映射只有群主与管理员看得到入口; 单聊, 备忘, 邮件群没有
ok(infoRows({ ...member, mapped: true }).includes("workspace") && !infoRows(member).includes("workspace"), "成员: 有映射才有工作区一行");
ok(infoRows(admin).includes("workspace") && infoRows(owner).includes("workspace") && pageAllowed(admin, "workspace"), "群主与管理员没映射也能进去建");
ok(!pageAllowed(member, "workspace") && pageAllowed({ ...member, mapped: true }, "workspace"), "成员直接打开没映射的工作区子页回群信息页");
ok(!infoRows({ ...dm, mapped: true }).includes("workspace") && !infoRows({ ...memo, mapped: true }).includes("workspace") && !infoRows({ ...owner, mail: true }).includes("workspace"), "单聊, 备忘, 邮件群没有工作区");
ok(canEditMapping(admin) && canEditMapping(owner) && canEditMapping({ ...base, accountOwner: true }) && !canEditMapping(member), "群主 (主人算) 与管理员改映射, 成员不能");
ok(inheritLine("room") === "本群覆盖" && inheritLine("domain", "开发") === "继承自域 开发" && inheritLine("project", "AIOA") === "继承自项目 AIOA" && inheritLine("project") === "继承自项目", "继承来源");
const st = (online: boolean, wsName?: string) => ({ mapping: { id: "m", scope: { kind: "project" as const, id: "j:a" as const }, binds: [{ conn: "c", ws: "w" }], conn: "c", ws: "w", owner: "u_pa", created: 1 }, level: "project" as const, status: { online, checkedAt: 1, ...(wsName ? { wsName } : {}), agents: [] } });
ok(workspaceValue(undefined) === "" && workspaceValue({ mapping: null }) === "未映射" && workspaceValue(st(true, "HX-AIOA")) === "HX-AIOA · 在线" && workspaceValue(st(false)) === "工作区 · 离线", "工作区一行的值");
ok(sessionText({}) === null && sessionText({ session: "pending" }) === "待初始化" && sessionText({ session: "ready", gen: 2 }) === "已初始化 · 第 2 轮", "会话状态");
ok(stateLabel({ state: "waiting" }).label === "等待" && stateLabel({ state: "working" }).tone === "success", "状态词与本机面板同");
const mine = new Set(["ctx_1"]);
ok(workspaceActs({ grant: "ctx_1" }, "u_in", "u_pa", mine).join() === "reset,revoke", "颁发人: 重置会话与吊销");
ok(workspaceActs({ grant: "ctx_2" }, "u_pa", "u_pa", mine).join() === "reset,revoke" && workspaceActs({}, "u_pa", "u_pa", mine).join() === "revoke", "映射主人: 本机直连的只能吊销");
ok(workspaceActs({ grant: "ctx_2" }, "u_in", "u_pa", mine).length === 0 && workspaceActs({}, undefined, "u_pa", mine).length === 0, "别人什么都没有");
ok(addPending(addPending([], { tok: "a", name: "x", at: 1 }), { tok: "a", name: "y", at: 2 }).map((p) => p.name).join() === "y", "待收回按令牌去重");

// #633 交互评审: 离线保留旧卡片, 一行一个状态, Hark 标注, 计划一种写法, 待收回在行上, 数字口径
const ag = (tok: string, extra: { grant?: string } = {}): MappedAgent => ({ tok, name: tok, state: "working", ...extra });
const on = { online: true, checkedAt: 100, wsName: "HX-AIOA", agents: [ag("h", { grant: "g1" }), ag("me")] };
const off = { online: false, checkedAt: 200, agents: [] };
ok(workspaceView(off, on).name === "HX-AIOA" && workspaceView(off, on).agents.length === 2 && workspaceView(off, on).stale === 100 && !workspaceView(off, on).online, "离线: 用最后一次在线的名字与 Agent, 标上次更新时刻");
ok(workspaceView(off).agents.length === 0 && workspaceView(off).stale === undefined && workspaceView(on, on).stale === undefined, "离线且没读到过: 空; 在线不算旧");
ok(workspaceValue(st(false), on) === "HX-AIOA · 离线", "群信息一行离线时仍写工作区名");
// #700 多个绑定: 按工作区分组, 名字写个数; 离线时组照最后一次在线的
const two = [{ conn: "c", ws: "w", name: "HX-AIOA", host: "本机" }, { conn: "v", ws: "h", name: "HX-Home", host: "VPS" }];
const onTwo = { ...on, binds: two.map((b) => ({ ...b, online: true })), agents: [ag("h", { grant: "g1" }), { ...ag("x"), conn: "v", ws: "h" }] };
const tv = workspaceView(onTwo, undefined, two);
ok(tv.name === "2 个工作区" && tv.groups.map((g) => `${bindTitle(g.bind)}:${g.agents.map((a) => a.tok).join()}`).join("|") === "HX-AIOA · 本机:h|HX-Home · VPS:x", "多个工作区: 每个一组, 组头 名字 · 接入");
ok(workspaceView(off, onTwo, two).groups[1]!.agents[0]!.tok === "x" && workspaceView(off, undefined, two).groups.every((g) => !g.bind.online && !g.agents.length), "离线: 组照最后一次在线的, 没读到过时组在而 Agent 空");
ok(bindTitle({ ws: "w9" }) === "w9", "没有名字快照时写 id");
const half = { ...onTwo, binds: [{ ...two[0]!, online: true }, { ...two[1]!, online: false }] };
ok(onlineState(tv).text === "在线" && onlineState(workspaceView(half, undefined, two)).text === "1 个离线" && onlineState(workspaceView(half, undefined, two)).tone === "warning" && onlineState(workspaceView(off, undefined, two)).text === "离线", "多个工作区: 全在线才写在线, 部分离线写个数");
ok(workspaceValue({ mapping: { binds: two }, status: half } as never) === "2 个工作区 · 1 个离线", "群信息一行也写部分离线");
ok(actBlocked("reset", false) !== null && actBlocked("revoke", false) === null && actBlocked("reset", true) === null, "离线: 重置会话停用并写原因, 吊销照常");
ok(stateLabel({ state: "working" }, true).label === "离线前: 在做" && stateLabel({ state: "waiting" }, true).tone === "muted", "离线: 胶囊写离线前的状态并去色");
ok(phaseText("impl") === "实现" && phaseText("VERIFY") === "验证" && phaseText("自定") === "自定", "检查点阶段写中文, 认不出的原样");
ok(offlineNote("3 分钟前").includes("下面是 3 分钟前的列表") && offlineNote("刚刚").includes("下面是刚才的列表") && offlineNote().includes("连上后显示"), "离线横幅: 下面是多久前的列表");
ok(dispatchLine({ product: "hark", name: "小 H" }) === "在 Hark 对话里发需求, 它在那里回复" && dispatchLine({ product: "codex" as never, name: "Codex" }) === null && dispatchLine({ name: "x" }) === null, "Hark 标 在 Hark 对话里发需求, 它在那里回复");
ok(planText({ planStep: 2, planTotal: 5 }) === "第 3/5 步" && planText({ planStep: 5, planTotal: 5 }) === "5/5 步做完" && planText({}) === null, "计划一种写法");
ok(outsideCount(on.agents) === 1 && outsideLine(1)?.includes("含 1 个本群外接入") && outsideLine(0) === null, "工作区比群里的 Agent 多出的是直连的");
ok(ownerGoneNote("room").includes("群主或管理员可以删掉") && !ownerGoneNote("project", "开发组").includes("可以删掉") && ownerGoneNote("project", "开发组").includes("项目 开发组的设置里删"), "建映射的人离开: 继承来的指向它所在的那层");
const pend = [{ tok: "x", name: "X", at: 150 }];
ok(settlePending(pend, { online: false, checkedAt: 300 }).length === 1 && settlePending(pend, { online: true, checkedAt: 120 }).length === 1 && settlePending(pend, { online: true, checkedAt: 300 }).length === 0, "待收回: 吊销之后读到在线才去掉");
const waiting = [{ tok: "h", name: "h", at: 150 }, { tok: "gone", name: "G", at: 150 }];
ok(liveAgents(workspaceView(off, on), waiting).map((a) => a.tok).join() === "me", "吊销了的不在卡片里, 也不计 Agent 数 (离线旧列表里的也拿掉)");
ok(dropPending(waiting, "h").map((p) => p.tok).join() === "gone", "待收回一行可关掉");

// 群公告摘要
ok(noticeSummary("  周五 发版\n\n记得 回归 ") === "周五 发版 记得 回归", "合成一行");
ok(noticeSummary("一二三四五", 3) === "一二三…", "按字形截断");
ok(noticeSummary(undefined) === "", "没有公告");

// 群文件: 已加载消息里带附件的, 新的在前, 撤回的不算, 同一文件只留最新
const f = (id: string) => ({ id, name: `${id}.log`, size: 10, mime: "text/plain" });
const msg = (seq: number, file?: ReturnType<typeof f>, extra: Record<string, unknown> = {}) => ({ seq, ts: seq * 1000, kind: "event", source: { name: "林" }, data: { title: "", ...(file ? { file } : {}) }, ...extra });
const got = filesOf([msg(1, f("a")), msg(2), msg(3, f("b")), msg(4, f("a")), msg(5, f("c"), { deleted: { mode: "recall" } }), { ...msg(6, f("d")), kind: "metric" }]);
ok(got.map((g) => `${g.file.id}@${g.seq}`).join() === "a@4,b@3", "群文件按新到旧, 去重, 不含撤回与指标");
// 群相册 (#691): 图片只进群相册, 群文件不再列图片; 子页与行人人都有
const pic = (id: string) => ({ id, name: `${id}.png`, size: 10, mime: "image/PNG" });
const mixed = [msg(1, f("a")), msg(2, pic("p")), msg(3, pic("q")), msg(4, pic("p"))];
ok(filesOf(mixed).map((g) => g.file.id).join() === "a", "群文件排除图片");
ok(photosOf(mixed).map((g) => `${g.file.id}@${g.seq}`).join() === "p@4,q@3", "群相册只有图片, 新到旧, 去重");
ok(parseInfo(["1105", "info", "album"])?.page === "album" && infoRows(member).includes("album") && infoRows(dm).includes("album"), "群相册子页与行");

console.log(`群信息页自测通过 ${n} 项`);
