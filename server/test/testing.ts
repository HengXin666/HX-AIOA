// 私有源服务端插件 (#207) 的单测夹具: 经 "@hx-aioa/server/testing" 引入
export { PDataStore } from "../src/plugins/pdata";
export { BOB, hub, OWNER, row } from "./sdk-fixture";
export { memSql } from "./sql";
export { expectView, overList, overText } from "./expect-view";
