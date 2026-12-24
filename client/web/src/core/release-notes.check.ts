// 更新说明 (#787, 切点 web.update.notes) 自测: node --import tsx client/web/src/core/release-notes.check.ts (不进应用包)
import { parseReleaseFile, releaseByArea, RELEASE_AREA_OTHER, RELEASE_AREAS } from "@hx-aioa/protocol";
import { freshPrs, latestAt, markSeen, notesDue, releaseNotes, releasePrUrl, seenFromLegacy } from "./release-notes-model";
import { mockFile } from "./release-notes-mock";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// release-notes.json (tools/release_notes.py --web 写的形状): 坏的版本与条目跳过, 认不出的功能区归 其他, #796 的旧格式当空
const raw = {
  versions: [
    {
      version: "2026.12.19",
      day: "2026-12-19",
      items: [
        { area: "账号与设置", text: "侧栏底部新增更新动态入口", kind: "feat", pr: 801, merged: "2026-12-19T11:00:00+08:00" },
        { area: "火星", text: "认不出的区", kind: "weird", pr: 800, merged: "2026-12-19T09:00:00+08:00" },
        { area: "群聊", text: "", kind: "fix", pr: 799, merged: "2026-12-19T08:00:00+08:00" },
        { area: "群聊", text: "回合卡执行记录只看这一回合", kind: "fix", pr: 799, merged: "2026-12-19T01:30:00+08:00" },
      ],
    },
    { version: "2026.12.18", day: "2026-12-18", items: [{ area: "外观", text: "强调色只在一处选", kind: "perf", pr: 790, merged: "2026-12-18T23:00:00+08:00" }] },
    { version: "2026.12.17", day: "2026-12-17", items: [{ area: "外观", text: "合入时间坏了", kind: "feat", pr: 780, merged: "昨天" }] },
    { version: "坏的", items: [] },
  ],
};
const file = parseReleaseFile(raw);
ok(file.versions.length === 3 && file.versions[0]!.items.length === 3, "空句与缺字段的跳过");
ok(file.versions[0]!.items[1]!.area === RELEASE_AREA_OTHER && file.versions[0]!.items[1]!.kind === "other", "认不出的功能区与种类");
ok(parseReleaseFile({ items: [{ id: 1, date: "2026-12-18", lines: ["x"] }] }).versions.length === 0 && parseReleaseFile(null).versions.length === 0, "旧格式与坏文件当空");
const sided = { versions: [{ version: "2026.12.20", day: "2026-12-20", items: ["web", "android", undefined].map((side, i) => ({ area: "群聊", text: `第 ${i} 条`, kind: "feat", pr: 900 + i, merged: "2026-12-20T10:00:00+08:00", side })) }] };
ok(parseReleaseFile(sided).versions[0]!.items.map((x) => x.pr).join() === "900,902", "Web 读不到只给安卓的条目");
ok(parseReleaseFile(sided, "android").versions[0]!.items.map((x) => x.pr).join() === "901,902", "安卓读不到只给 Web 的条目");
ok(RELEASE_AREAS[RELEASE_AREAS.length - 1] === RELEASE_AREA_OTHER, "其他 在功能区表最后");
ok(releaseByArea([{ area: "其他" }, { area: "安卓" }, { area: "群聊" }, { area: "群聊" }]).map((g) => `${g.area}${g.items.length}`).join() === "群聊2,安卓1,其他1", "按功能区表的顺序分组, 其他 最后");

const data = releaseNotes(file);
ok(data.notes.map((x) => x.version).join() === "2026.12.19,2026.12.18", "合入时间认不出的版本整个跳过");
ok(data.notes[0]!.at === Date.parse("2026-12-19T11:00:00+08:00") && latestAt(data) === data.notes[0]!.at, "一版的时间是最晚合入的");
ok(latestAt(releaseNotes({ versions: [] })) === 0, "没有数据");

// 什么时候弹, 弹哪些 (按合入时间)
const T = (s: string) => Date.parse(`2026-12-${s}+08:00`);
ok(notesDue(data, null).length === 0, "第一次用不弹");
ok(notesDue(data, { at: latestAt(data) }).length === 0, "都看过不弹");
const due = notesDue(data, { at: T("19T05:00:00") });
ok(due.length === 1 && due[0]!.items.map((x) => x.pr).join() === "801,800", "上次看到 12-19 早上: 只弹之后合入的两条, 仍在 12.19 这一版");
ok(notesDue(data, { at: T("18T00:00:00") }).map((x) => x.version).join() === "2026.12.19,2026.12.18", "跨几版各成一块");

// 看过后记下, 更新页标 新
ok(JSON.stringify(markSeen(null, 5)) === '{"at":5}', "第一次记下");
ok(JSON.stringify(markSeen({ at: 3 }, 5)) === '{"at":5,"prev":3}', "有更晚的往前挪");
ok(markSeen({ at: 5, prev: 1 }, 5).prev === 1 && markSeen({ at: 6 }, 5).at === 6, "没有更晚的不动");
ok([...freshPrs(data, { at: T("19T05:00:00") })].sort().join() === "800,801", "还没看过的标 新");
ok([...freshPrs(data, { at: latestAt(data), prev: T("18T12:00:00") })].sort().join() === "790,799,800,801", "都看过: 上次那批标 新");
ok(freshPrs(data, { at: latestAt(data) }).size === 0 && freshPrs(data, null).size === 0, "没有上一次不标");

// #796 弹窗记的最大 PR 号搬过来
ok(seenFromLegacy(data, 799)?.at === T("19T01:30:00"), "旧记录: 那个号及以前的算看过");
ok(notesDue(data, seenFromLegacy(data, 799)).flatMap((x) => x.items.map((i) => i.pr)).join() === "801,800", "搬过来后只弹更新的");
ok(seenFromLegacy(data, Number("x")) === null && seenFromLegacy(data, 0) === null, "旧记录坏了当没有");

// 截图假数据与生成脚本同形状
const mock = releaseNotes(parseReleaseFile(JSON.parse(JSON.stringify(mockFile()))));
ok(mock.notes.length >= 4 && mock.notes.every((x) => x.items.length), "假数据能读");

// 编号点开去对应 PR (#918)
ok(releasePrUrl(223) === "https://github.com/HengXin666/HX-AIOA/pull/223", "PR 号拼成 GitHub PR 链接");

console.log(`release-notes 自测通过 (${n} 条)`);
