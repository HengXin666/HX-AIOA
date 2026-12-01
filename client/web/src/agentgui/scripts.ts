import { useCallback, useEffect, useState } from "react";
import type { HostConn } from "./conn";

// 项目脚本 (照 t3code projectScripts.ts): 探针 scripts/list / scripts/save, 按会话所在项目 (worktree 会话归主仓库)
export type ScriptIcon = "play" | "test" | "build" | "lint" | "debug" | "setup";
export type Script = { id: string; name: string; cmd: string; icon: ScriptIcon; setup?: boolean };
export type Scripts = { project: string; scripts: Script[]; pkg: { name: string; cmd: string }[] };
const ID_LEN = 8;
// 名字或命令里的词 -> 图标 (t3code 让人选, 这里先猜, 编辑框里可改)
const GUESS: [RegExp, ScriptIcon][] = [
  [/test|spec|e2e|vitest|jest/i, "test"],
  [/build|compile|bundle|pack/i, "build"],
  [/lint|check|fmt|format|typecheck/i, "lint"],
  [/debug|inspect/i, "debug"],
  [/setup|install|bootstrap|init/i, "setup"],
];

export const guessIcon = (name: string, cmd = ""): ScriptIcon => GUESS.find(([re]) => re.test(name) || re.test(cmd))?.[1] ?? "play";
export const newScriptId = (): string => Math.random().toString(36).slice(2, 2 + ID_LEN).padEnd(ID_LEN, "0");

/** 新建 worktree 会话后要跑的 setup 脚本: NewSession 记下, 会话页取走 (只跑一次) */
const SETUP_KEY = (host: string, sid: string) => `aioa.ag.setup.${host}.${sid}`;
export const markSetup = (host: string, sid: string): void => localStorage.setItem(SETUP_KEY(host, sid), "1");
export function takeSetup(host: string, sid: string): boolean {
  const k = SETUP_KEY(host, sid);
  const v = localStorage.getItem(k) === "1";
  localStorage.removeItem(k);
  return v;
}

/** 当前会话项目的脚本; 旧探针 (没有 caps.scripts) 返回 null */
export function useScripts(c: HostConn, sid: string, on: boolean) {
  const [data, setData] = useState<Scripts | null>(null);
  const load = useCallback(() => {
    if (!on || !sid) return;
    void c.hx<Scripts>("scripts/list", { sid }).then(setData, () => setData(null));
  }, [c, sid, on]);
  useEffect(load, [load]);
  const save = async (scripts: Script[]) => setData(await c.hx<Scripts>("scripts/save", { sid, scripts }));
  return { data, load, save };
}
