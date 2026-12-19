import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudMediaProxyUrl } from "@hx-aioa/protocol";
import { normalizeMessage, recordItems } from "../src/cloud-agent/render";

const AT = { gateway: "gw", base: "https://hark.example", accountId: "acc" };

test("执行记录带图 (#712): 条目带上这条的图片与文件 (代理地址照归一结果), 只有附件的正文不写占位, 有正文的照旧", () => {
  const list = [
    normalizeMessage({ id: "m1", role: "user", text: "画一张对比图", createdAt: 1 }, AT),
    normalizeMessage({ id: "a1", role: "assistant", text: "", media: [{ kind: "image", path: "harkatt://img/cmp.png", name: "cmp.png", mimeType: "image/png" }], createdAt: 2 }, AT),
    normalizeMessage({ id: "a2", role: "assistant", text: "图在上面, 另附报告", artifacts: [{ name: "报告.pdf", signedUrl: "https://cdn.example/r.pdf?signature=x", mimeType: "application/pdf" }], createdAt: 3 }, AT),
    normalizeMessage({ id: "a3", role: "assistant", text: "没有附件", createdAt: 4 }, AT),
  ];
  const items = recordItems(list, "hark_m1");
  const pic = items.find((i) => i.id === "a1")!;
  assert.equal(pic.text, "", "只有附件: 不写 [图片] 占位");
  assert.deepEqual(pic.media, [{ kind: "image", name: "cmp.png", url: cloudMediaProxyUrl("gw", "acc", "harkatt://img/cmp.png"), mime: "image/png" }]);
  const doc = items.find((i) => i.id === "a2")!;
  assert.equal(doc.text, "图在上面, 另附报告");
  assert.equal(doc.media?.[0]?.kind, "file");
  assert.equal(doc.media?.[0]?.url, "https://cdn.example/r.pdf?signature=x", "签名直链原样");
  assert.equal(items.find((i) => i.id === "a3")!.media, undefined, "没附件不带 media");
  assert.deepEqual(items.map((i) => !!i.mine), [true, true, true, true], "这一回合的都标 mine");
});
