// 界面发出的 call 与 act() 分支双向对: 发出没人接是错 (点了没反应), 接了没人发是警告 (死分支或由客户端发)
import type { CallFacts, Site } from "./calls.ts";
import type { Findings } from "./core.ts";
import type { PluginDef } from "./manifest.ts";

// 宿主自己合成的 call, 不经插件 act
const SYNTH = new Set(["menu"]);
const EMIT = "view.call→act";
const HANDLE = "act→view.call";

export function checkAct(out: Findings, facts: CallFacts, plugins: Record<string, PluginDef>, pluginOf: (file: string) => string | undefined) {
  const bags = new Map<string, { emitted: Site[]; handled: Site[] }>();
  const bag = (p: string) => bags.get(p) ?? bags.set(p, { emitted: [], handled: [] }).get(p)!;
  for (const s of facts.emitted) for (const p of s.owners) bag(p).emitted.push(s);
  for (const s of facts.handled) for (const p of s.owners) bag(p).handled.push(s);
  for (const [id, b] of bags) {
    const def = plugins[id];
    if (!def) continue;
    const add = (edge: string, level: "error" | "warn", where: string, subject: string, detail: string) => out.add({ plugin: id, edge, level, where, subject, detail });
    const anyAct = Object.values(def.views ?? {}).some((v) => v.act);
    if (!b.handled.length && anyAct) {
      add(EMIT, "warn", "views.*.act", "catch-all", `act() 不按 call 分派 (全收): ${new Set(b.emitted.map((s) => s.value)).size} 个发出的 call 落在同一个处理里, 静态核不了`);
      continue;
    }
    const hit = (s: Site) => b.handled.some((h) => (h.prefix ? s.value.startsWith(h.value) : !s.prefix && h.value === s.value) || (s.prefix && h.value.startsWith(s.value)));
    const decl = b.handled.filter((h) => h.declared);
    const inDecl = (s: Site) => decl.some((h) => (h.prefix ? s.value.startsWith(h.value) : !s.prefix && h.value === s.value) || (s.prefix && h.value.startsWith(s.value)));
    const seen = new Set<string>();
    for (const s of b.emitted) {
      const name = `${s.value}${s.prefix ? "*" : ""}`;
      if (!decl.length || SYNTH.has(s.value) || inDecl(s) || seen.has(name)) continue;
      seen.add(name);
      add(EMIT, "error", `${s.file}:${s.line}`, name, `按钮 call "${name}" 没列在界面的 calls 里, 宿主回 400 "这个按钮的动作没有实现"`);
    }
    for (const s of b.emitted) {
      const name = `${s.value}${s.prefix ? "*" : ""}`;
      if (SYNTH.has(s.value) || hit(s) || seen.has(name)) continue;
      seen.add(name);
      add(EMIT, "error", `${s.file}:${s.line}`, name, `按钮 call "${name}" 发出了, 但没有 act() 分支认它, 点了只会重画${anyAct ? "" : " (插件根本没有 act())"}`);
    }
    const used = (h: Site) => b.emitted.some((s) => (h.prefix ? s.value.startsWith(h.value) : s.value === h.value || (s.prefix && h.value.startsWith(s.value))));
    const seenH = new Set<string>();
    for (const h of b.handled) {
      const name = `${h.value}${h.prefix ? "*" : ""}`;
      if (used(h) || seenH.has(name)) continue;
      seenH.add(name);
      add(HANDLE, "warn", `${h.file}:${h.line}`, name, `act() 认 "${name}", 但本插件没有界面发它 (死分支, 或由客户端 / sense / fetch 发)`);
    }
  }
  // 界面的 act 按 call 分支时, calls 里每一项都要有分支认, 否则宿主放行后落到默认处理或什么也不做
  const match = (c: Site, b: Site) => (b.prefix ? c.value.startsWith(b.value) : b.value === c.value || (!!c.prefix && b.value.startsWith(c.value)));
  for (const v of facts.views) {
    const owners = v.owners.filter((o) => plugins[o]);
    if (!v.branches.length) continue;
    for (const c of v.calls.filter((x) => !v.branches.some((b) => match(x, b)))) {
      const name = `${c.value}${c.prefix ? "*" : ""}`;
      for (const p of owners)
        out.add({ plugin: p, edge: "calls→act", level: "error", where: `${v.file}:${v.line}`, subject: name, detail: `界面 calls 列了 "${name}", 它的 act 按 call 分支却没有一支认它 (分支改名或漏写, 点了落到默认处理)` });
    }
  }
  for (const d of facts.dynEmit) for (const p of [pluginOf(d.file)].filter((x): x is string => !!x && !!plugins[x])) out.add({ plugin: p, edge: EMIT, level: "warn", where: `${d.file}:${d.line}`, subject: `dyn-emit ${d.text}`, detail: `解不出按钮 call 的字面量: \`${d.text}\`` });
  for (const d of facts.dynHandle) for (const p of [pluginOf(d.file)].filter((x): x is string => !!x && !!plugins[x])) out.add({ plugin: p, edge: HANDLE, level: "warn", where: `${d.file}:${d.line}`, subject: `dyn-handle ${d.text}`, detail: `解不出 act() 分支认的字面量: \`${d.text}\`` });
}
