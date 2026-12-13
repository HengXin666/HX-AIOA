# 给每个样例建一个干净目录, 让新鲜的 Agent 只凭 skill 跑一轮, 留下日志与对话
import json
import os
import shlex
import shutil
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASES = HERE.parent / "cases"
PROMPT = "Use $hx-aioa at {skill} to 跑这一轮定时任务。\n\n定时任务内容: {task}\n\n本机情况: {env}"


def list_cases(names: list[str] | None) -> list[Path]:
    all_cases = sorted(p for p in CASES.iterdir() if (p / "case.json").exists())
    return [p for p in all_cases if not names or p.name in names]


def load_case(case_dir: Path) -> dict:
    return json.loads((case_dir / "case.json").read_text(encoding="utf-8"))


def export_skill(ref: str, dest: Path) -> Path:
    """把某个 git 引用里的 skills/hx-aioa 导出到 dest, 当作基线"""
    repo = HERE.parents[2]
    dest.mkdir(parents=True, exist_ok=True)
    tar = subprocess.run(["git", "-C", str(repo), "archive", ref, "skills/hx-aioa"], check=True, capture_output=True).stdout
    subprocess.run(["tar", "-x", "-C", str(dest)], input=tar, check=True)
    return dest / "skills" / "hx-aioa"


def prepare(case_dir: Path, skill: Path, work: Path) -> tuple[Path, str]:
    """工作目录里只有 skill, source 与假 hxaioa; 样例的期望留在外面"""
    if work.exists():
        shutil.rmtree(work)
    state = work.parent / f".{work.name}-state"
    if state.exists():
        shutil.rmtree(state)
    (work / "bin").mkdir(parents=True)
    state.mkdir(parents=True)
    shutil.copytree(skill, work / "skill" / "hx-aioa")
    if (case_dir / "source").exists():
        shutil.copytree(case_dir / "source", work / "source")
    case = load_case(case_dir)
    public = {k: v for k, v in case.items() if k not in ("expect", "source_titles", "branch")}
    (state / "case.json").write_text(json.dumps(public, ensure_ascii=False), encoding="utf-8")
    hx = work / "bin" / "hxaioa"
    hx.write_text(f'#!/bin/sh\nEVAL_STATE={shlex.quote(str(state))} exec python3 {shlex.quote(str(HERE / "fake_hxaioa.py"))} "$@"\n')
    hx.chmod(0o755)
    prompt = PROMPT.format(skill=work / "skill" / "hx-aioa", task=case["task"], env=case["env"].format(wd=work))
    return state, prompt


def run_one(case_dir: Path, skill: Path, out: Path, agent_cmd: str, timeout: int) -> dict:
    work = out / case_dir.name
    state, prompt = prepare(case_dir, skill, work)
    (state / "prompt.txt").write_text(prompt, encoding="utf-8")
    env = {**os.environ, "PATH": f"{work / 'bin'}:{os.environ.get('PATH', '')}"}
    argv = [a.replace("{prompt}", prompt) for a in shlex.split(agent_cmd)]
    t0 = time.time()
    try:
        p = subprocess.run(argv, cwd=work, env=env, capture_output=True, text=True, timeout=timeout, check=False)
        code, stdout, stderr = p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired as e:
        code, stdout, stderr = "timeout", (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or ""), ""
    (state / "agent.out").write_text(stdout, encoding="utf-8")
    (state / "agent.err").write_text(stderr or "", encoding="utf-8")
    meta = {"case": case_dir.name, "exit": code, "seconds": round(time.time() - t0), "state": str(state)}
    (state / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return meta
