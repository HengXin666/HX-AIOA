// 网页里编辑工作流定义 (#221): 读原文, 只校验不落盘 (编辑时的预览), 保存 (先校验, 文件在别处改过就拒), 删除
// 文件只在项目的 .hxoa/workflows/ 下, 文件名只许字母数字 . _ -, 不跟随目录外的路径
import fs from "node:fs";
import path from "node:path";
import { DEFS_DIR, EXT, FILE_BYTES, defView, parseDef, readDefs } from "./probe-agent-workflow-def.mjs";

const UTF8 = "utf8";
const FILE_RE = /^[\w.-]{1,60}\.json$/;
const TEXT_MAX = FILE_BYTES;
const TMP = ".tmp";

// "x.json" 或 ".hxoa/workflows/x.json" -> { rel, abs }
function defFile(cwd, file) {
  const name = path.posix.basename(String(file ?? ""));
  if (!FILE_RE.test(name) || name.startsWith(".")) throw new Error(`定义文件名不对: ${file}`);
  return { rel: [...DEFS_DIR, name].join("/"), abs: path.join(cwd, ...DEFS_DIR, name) };
}

const readText = (abs) => {
  try {
    return fs.readFileSync(abs, UTF8);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};

function textOf(p) {
  const text = typeof p.text === "string" ? p.text : "";
  if (!text.trim()) throw new Error("定义是空的");
  if (Buffer.byteLength(text, UTF8) > TEXT_MAX) throw new Error(`定义太大 (最多 ${TEXT_MAX / 1024} KB)`);
  return text;
}

// 别处改过 (原文不是打开时那份) 就拒, 不覆盖
function sameBase(cur, p) {
  if (typeof p.base !== "string") return;
  if (cur !== p.base) throw new Error("文件在别处被改过, 重新打开再改");
}

// 校验原文, 再查同项目里别的文件有没有同名工作流
function check(cwd, text, rel) {
  const r = parseDef(text);
  if (!r.def) return { problems: r.problems };
  const other = readDefs(cwd).defs.find((d) => d.name === r.def.name && d.file !== rel);
  if (other) return { problems: [{ line: 1, message: `工作流名重复: ${r.def.name} (已在 ${other.file})` }] };
  return { def: r.def, problems: [] };
}

// 预览: 摘要 (触发说明, 步数) + 每一步的名字与种类
const preview = (def) => ({ ...defView(def), plan: def.steps.map((s) => ({ name: s.name, kind: s.kind })) });

/** hx workflow/source, check, save, delete; cwd 已校验过 */
export function editHx(cwd, m, p = {}) {
  switch (m) {
    case "workflow/source": {
      const f = defFile(cwd, p.file);
      const text = readText(f.abs);
      if (text === null) throw new Error(`没有这个文件: ${f.rel}`);
      return { file: f.rel, text };
    }
    case "workflow/check": {
      const rel = p.file ? defFile(cwd, p.file).rel : undefined;
      const r = check(cwd, textOf(p), rel);
      return { problems: r.problems, ...(r.def ? { def: preview(r.def) } : {}) };
    }
    case "workflow/save": {
      const text = textOf(p);
      const given = p.file ? defFile(cwd, p.file) : null;
      const r = check(cwd, text, given?.rel);
      if (!r.def) return { saved: false, problems: r.problems };
      // 新建按工作流名起文件名; 已有同名文件就拒, 免得盖掉
      const f = given ?? defFile(cwd, `${r.def.name}${EXT}`);
      const cur = readText(f.abs);
      if (given) sameBase(cur, p);
      else if (cur !== null) throw new Error(`已有 ${f.rel}, 换个工作流名`);
      fs.mkdirSync(path.dirname(f.abs), { recursive: true });
      const tmp = `${f.abs}${TMP}`;
      fs.writeFileSync(tmp, text, UTF8);
      fs.renameSync(tmp, f.abs);
      return { saved: true, file: f.rel, problems: [], def: preview({ ...r.def, file: f.rel }) };
    }
    case "workflow/delete": {
      const f = defFile(cwd, p.file);
      const cur = readText(f.abs);
      if (cur === null) return { deleted: false };
      sameBase(cur, p);
      fs.rmSync(f.abs);
      return { deleted: true, file: f.rel };
    }
    default:
      return undefined;
  }
}
