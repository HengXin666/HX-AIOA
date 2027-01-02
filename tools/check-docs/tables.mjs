// check-docs 的登记表: 禁用端口与禁用说法, 都是主人拍板的决定; 新增一条写明日期与原因

// 禁用端口: 文档里写到就报错
export const BANNED_PORTS = [
  { port: 29178, date: "2027-01-02", reason: "docker botark-web 已禁用, 真网关是桌面 AppImage BotArk REST 127.0.0.1:29179" },
];

// 禁用说法: pattern 命中且 unless 不命中时报错; unless 放过 "不要 / 已禁用" 这类登记禁令本身的句子
// near 非空时只在同一行也命中 near 时才算
const NEGATE = /不要|不用|不再|禁用|禁止|弃用|已删|删掉|去掉|移除|没有|不画|不加|banned|deprecated|removed/i;
export const BANNED_PHRASES = [
  {
    id: "botark-web",
    pattern: /botark-web/i,
    unless: NEGATE,
    date: "2027-01-02",
    reason: "docker botark-web 已禁用, 网关用桌面 AppImage BotArk REST 127.0.0.1:29179",
  },
  {
    id: "29178",
    // host:29178 由端口检查报, 这里只抓单写的端口号
    pattern: /(?<![:\d])29178\b/,
    unless: NEGATE,
    date: "2027-01-02",
    reason: "29178 是已禁用的 docker botark-web 端口, 用 29179",
  },
  {
    id: "at-row-left-line",
    pattern: /左线|左侧竖线|左边竖线|左竖线|左侧色条|border-l\b/,
    near: /@|提及|mention/i,
    unless: NEGATE,
    date: "2027-01-01",
    reason: "@ 提及行不画左侧竖线 (PR #2537 已删)",
  },
];
