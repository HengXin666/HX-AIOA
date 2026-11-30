// 回复里的单个换行照写的显示 (同 t3code 对话 markdown 管线里的 remark-breaks): 段落里的软换行变成 <br>, 代码块与行内代码不动
type MdNode = { type: string; value?: string; children?: MdNode[] };

const LINE_END = /\r?\n|\r/;

function walk(n: MdNode): void {
  if (!n.children) return;
  const out: MdNode[] = [];
  for (const c of n.children) {
    if (c.type === "text" && c.value && LINE_END.test(c.value)) {
      c.value.split(LINE_END).forEach((s, i) => {
        if (i > 0) out.push({ type: "break" });
        if (s) out.push({ type: "text", value: s });
      });
      continue;
    }
    walk(c);
    out.push(c);
  }
  n.children = out;
}

/** remark 插件: 交给 HX-UI Markdown 的 remarkPlugins */
export function remarkSoftBreaks() {
  return (tree: MdNode) => walk(tree);
}
