// check-docs 的自测: 在临时目录造最小仓库, 逐条核对检查器的判定
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkDocs } from "./run.mjs";

const REPO = {
  "server/src/a.ts": "export const X = 1;\n",
  "server/src/context/store.ts": "export {};\n",
  "server/src/routes.ts": 'export const PATH_T = "/api/v1/topics";\nconst r = new RegExp(`^${PATH_T}/([^/]+)/close$`);\nexport const CTX_FILE = "context/SKILL.md";\n',
  "client/android/app/src/main/java/com/x/browser/Browser.kt": "object Browser { fun open() {} }\n",
  "docs/ok.md": "有 `server/src/a.ts` 与 `browser/Browser.open`, 虚拟路径 `context/SKILL.md`, 接口 `POST topics/:n/close`\n",
  "docs/missing.md": "写到 `server/src/gone.ts`\n",
  "docs/member-ext.md": "写到 `browser/Browser.ts`\n",
  "docs/table.md": "| 功能 | t3code 文件 | 本端 | 盘点时的位置 |\n| --- | --- | --- | --- |\n| x | `chat/Gone.tsx` | `server/src/gone.ts` | `server/src/old.ts` |\n- [x] 删了 `server/src/old2.ts`\n",
  "docs/ignored.md": "外部 `server/src/gone.ts` <!-- check-docs: ignore -->\n",
  "docs/banned.md": "网关端口 29178\n",
  "docs/banned-ok.md": "29178 已禁用, 用 29179\n",
};

const CASES = [
  ["docs/ok.md", 0, "存在的路径, 类名.方法, 源码里的虚拟路径, :param 接口都不报"],
  ["docs/missing.md", 1, "不存在的路径是 error"],
  ["docs/member-ext.md", 1, "类名.文件后缀 不当成员放过"],
  ["docs/table.md", 1, "表头点名别的仓库或盘点时的列不查, 本仓库列照查; 已勾的清单项不查"],
  ["docs/ignored.md", 0, "ignore 标记压掉本行"],
  ["docs/banned.md", 1, "禁用端口 29178 是 error"],
  ["docs/banned-ok.md", 0, "登记禁令本身的句子不算"],
];

export function selfTest() {
  const root = mkdtempSync(join(tmpdir(), "check-docs-"));
  let ok = true;
  try {
    for (const [f, body] of Object.entries(REPO)) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      writeFileSync(join(root, f), body);
    }
    for (const [doc, want, what] of CASES) {
      const { errors, findings } = checkDocs(root, { targets: [doc] });
      const pass = errors === want && (want > 0 || findings.length === 0);
      if (!pass) ok = false;
      console.log(`${pass ? "ok  " : "FAIL"} ${what}${pass ? "" : ` (${doc}: 要 ${want} 个错误, 实得 ${errors}; ${JSON.stringify(findings)})`}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  console.log(ok ? "自测通过" : "自测失败");
  return ok;
}
