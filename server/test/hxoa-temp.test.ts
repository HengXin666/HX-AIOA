import assert from "node:assert/strict";
import { test } from "node:test";

// hxoa#87: hxoad 自己标了 temp 的令牌与工作区, 和 AIOA 颁发的一样收进默认收起的一组
const { hxoaSplitTokens, HXOA_TEMP_TEXT } = await import("@hx-aioa/protocol");
const { connSection } = await import("../src/hxoa/view");
const { toState } = await import("../src/hxoa/wire");
const { ui } = await import("../src/plugins/sdk/view");
const { expectView } = await import("./expect-view");

const conn = { id: "c1", name: "VPS", base: "https://h.example", at: 1, kind: "admin", hello: { server: "hxoad/2.30.7" } } as never;

test("hxoa#87: hxoad 标了 temp 的令牌算 Agent 临时, 它在 home 库的配对跟着走", () => {
  const st = toState({ workspaces: [
    { id: "w1", name: "HX-AIOA", home: "h1", tokens: [{ id: "a1", label: "hark", home: "p1" }, { id: "a2", label: "agent-2", home: "p2", temp: true }] },
    { id: "h1", name: "HX-Home", home_lib: true, tokens: [{ id: "p1", label: "hark", auto: true }, { id: "p2", label: "agent-2", auto: true }] },
  ] });
  const all = st.workspaces.flatMap((w) => w.tokens);
  assert.deepEqual(hxoaSplitTokens(st.workspaces[0]!.tokens, new Set(), all).temp.map((t) => t.id), ["a2"]);
  assert.deepEqual(hxoaSplitTokens(st.workspaces[1]!.tokens, new Set(), all).temp.map((t) => t.id), ["p2"]);
});

test("hxoa#87: hxoad 标了 temp 的工作区收进默认收起的一组, 整页过 expectView", () => {
  const st = toState({ server: "hxoad/2.30.7", workspaces: [
    { id: "w1", name: "HX-AIOA", workers: true, tokens: [{ id: "a1", label: "hark" }] },
    { id: "w2", name: "wt-once", workers: true, temp: true, tokens: [{ id: "b1", label: "agent-9" }] },
  ] });
  const node = connSection(conn, st, new Map(), new Set());
  expectView(ui.view([node]), { slot: "app.page" });
  assert.equal(node.t, "section");
  const nodes = node.t === "section" ? node.nodes : [];
  const list = nodes.find((n) => n.t === "list");
  assert.deepEqual(list?.t === "list" && list.rows.map((r) => r.title), ["HX-AIOA"], "自己的工作区常显");
  const tree = nodes.find((n) => n.t === "tree");
  const g = tree?.t === "tree" ? tree.nodes[0] : undefined;
  assert.deepEqual([g?.title, g?.open, g?.rows?.map((r) => r.title)], [HXOA_TEMP_TEXT.wsTitle(1), false, ["wt-once"]]);
});
