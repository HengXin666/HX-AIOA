// 自测夹具: 每例在内存里改坏一条前后端的边, 扫描必须报出这条边的错误; pass 是要重建 TS 程序重算的那一侧; 源码改了对不上时按新代码改夹具
export type Case = { name: string; file: string; old: string; new: string; expect: RegExp; pass?: "calls" | "limits"; alt?: Omit<Case, "name" | "expect" | "pass"> };

const BGM = "plugins/hengxin666.bgm/plugin.json";
const METRO = "plugins/hengxin666.metro/plugin.json";
const DRIVE = "plugins/hengxin666.drive/plugin.json";

export const CASES: Case[] = [
  // ViewDef 声明了 calls 时漏列一项 (宿主 400); 还没声明 calls 的代码退回到改 act 分支名
  { name: "M1 calls 漏列 / act 分支改名", file: "server/src/bgm/plugin.ts", old: ", ...Object.values(PAGE_CALL)]", new: "]", expect: /view\.call→act .*"unlink"/, pass: "calls", alt: { file: "server/src/bgm/view.ts", old: "if (call === CALL.unlink) {", new: 'if (call === "unlink_old") {' } },
  { name: "M2 action 路径漂移", file: BGM, old: '"path": "/api/v1/bgm/search"', new: '"path": "/api/v1/bgm/find"', expect: /action\.call→route .*bgm\.search/ },
  { name: "M3 action 方法漂移", file: BGM, old: '"method": "GET",\n          "path": "/api/v1/bgm/calendar"', new: '"method": "POST",\n          "path": "/api/v1/bgm/calendar"', expect: /action\.call→route .*calendar/ },
  { name: "M4 命令接口漂移", file: METRO, old: '"/api/v1/metro/trip/auto"', new: '"/api/v1/metro/trip/start-auto"', expect: /command\.run\.api→route .*metro\.go/ },
  { name: "M5 挂载界面拼错", file: METRO, old: '"view": "hengxin666.metro.glance"', new: '"view": "hengxin666.metro.glanse"', expect: /mount→view/ },
  { name: "M6 设置键漂移", file: "server/src/metro/service.ts", old: "this.ctx.settings(u)[SETTING_PROVIDER]", new: 'this.ctx.settings(u)["hengxin666.metro.prov"]', expect: /settings read→manifest/ },
  { name: "M7 审批 Map 少了一项", file: "server/src/plugins/todo-item-view.ts", old: "REVIEW_VIEW_CALL.approve, REVIEW_VIEW_CALL.reject", new: "REVIEW_VIEW_CALL.reject", expect: /(view\.call|calls)→act .*rv\.approve/, pass: "calls" },
  { name: "M8 action 没实现", file: DRIVE, old: '"id": "hengxin666.drive.mkdir"', new: '"id": "hengxin666.drive.make_dir"', expect: /action→def\.actions|def\.actions→manifest/ },
  { name: "M9 界面没声明", file: BGM, old: '"id": "hengxin666.bgm.today",', new: '"id": "hengxin666.bgm.todayx",', expect: /view→code|widget→view|mount→view/ },
  { name: "M10 按钮 call 拼错", file: "server/src/bgm/remind.ts", old: 'ui.action(REMIND_CALL.toggle, "今日更新提醒"', new: 'ui.action("remind.togle", "今日更新提醒"', expect: /view\.call→act .*remind\.togle/, pass: "calls" },
  { name: "M11 路径参数没声明", file: DRIVE, old: '"id": "hengxin666.drive.list"', new: '"id": "hengxin666.drive.list", "call": {"method": "GET", "path": "/api/v1/drive/{node}/list"}', expect: /action\.call→route|action\.input↔path/ },
  { name: "M12 列表截断大于协议上限", file: "server/src/gh/view.ts", old: "const OPS_SHOWN = 8;", new: "const OPS_SHOWN = 300;", expect: /limit→protocol .*OPS_SHOWN/, pass: "limits" },
  { name: "M13 文本截断大于协议上限", file: "server/src/hxoa/view.ts", old: "const PATHS_MAX = 80;", new: "const PATHS_MAX = 800;", expect: /limit→protocol .*PATHS_MAX/, pass: "limits" },
];
