// 特化模型 (#1780) 的两端样例: 跑服务端 PromptStore 真实算出模型表与预览 (默认, Hark 特化, 一个只改了 keep 节的 B 模型), 写到 protocol/fixtures/spec-model/sample.json
// 安卓解码单测与设置页截图读它; 协议或默认正文改了重跑: node --import tsx tools/gen-spec-model.ts [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { sectionBody, SPEC_HARK } from "@hx-aioa/protocol";
import { PROMPT_DEFAULTS } from "../server/src/prompts/defaults";
import { PromptStore } from "../server/src/prompts/store";

const OUT = "protocol/fixtures/spec-model/sample.json";
async function main(): Promise<void> {
  const m = new Map<string, unknown>();
  const store = new PromptStore({ get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => void m.set(k, v) } as never);
  await store.setActive(SPEC_HARK);
  const b = await store.createModel({ name: "我的 Hark" });
  if (typeof b === "string") throw new Error(b);
  const keep = `${sectionBody(PROMPT_DEFAULTS["connect-parts"], "keep")}\n每次更新完在群里说一句。`;
  const put = await store.putStep(b.id, "connect-parts#keep", keep, "u1", () => null, 1766800000000);
  if (typeof put === "string") throw new Error(put);
  const out = {
    state: store.modelsState(),
    previews: { default: store.modelPreview("default"), [SPEC_HARK]: store.modelPreview(SPEC_HARK), b: store.modelPreview(b.id, "connect-parts#keep") },
  };
  const text = `${JSON.stringify(out, null, 1).replaceAll(b.id, "m_sample01")}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(OUT, "utf8") !== text) (console.error(`${OUT} 不是最新, 跑 node --import tsx tools/gen-spec-model.ts`), process.exit(1));
  } else writeFileSync(OUT, text);
}

void main();
