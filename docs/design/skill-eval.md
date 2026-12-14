# skill forward-test 与评分 (#664)

`tools/skill-eval/` 证明核心 skill `skills/hx-aioa` 改了之后推送真的变好: 同一批固定样例, 让不知道自己在被测的新 Agent 分别用基线 (origin/main) 与新版 skill 跑一轮, 再用确定性检查和 LLM 评分比较

## 组成

- `cases/<样例>/case.json`: 定时任务原文, 本机情况, 主人的长期记忆与群消息, 子群的推送 (周报用); `expect` 与 `source_titles` 只给检查用, 不进被测 Agent 的目录
- `cases/<样例>/source/`: 真实 linux.do 帖子的精简 json (去掉了用户名与头像), 价格样例另带近 90 天搜 "内存" 的旧帖
- `skill_eval/fake_hxaioa.py`: 假的 `hxaioa`, 按样例回答 `memory` `read` `me` `next` 等, 把 feed, 消息, 报告记进日志; feed 按 `protocol/src/v1/feed.ts` 的上限校验, 不合法就像服务端一样回 422
- `skill_eval/limits.py`: 上限从协议源码里读, 不另抄数字
- `skill_eval/checks.py`: 确定性检查 (feed 被收下, 只用协议字段, 每条有来源, 没有 "详见原帖" 一类的推诿, 标题不照抄原帖; 各分支的要点)
- `skill_eval/judge.py` 与 `rubric/v1.md`: LLM 评分, 评分人看不到版本; 改评分表时加新文件 `v2.md`, 旧报告仍能对上版本

## 用法

```bash
cd tools/skill-eval
uv run python skill_eval/cli.py run --ref origin/main --out /tmp/skill-eval-runs/old
uv run python skill_eval/cli.py run --skill ../../skills/hx-aioa --out /tmp/skill-eval-runs/new
uv run python skill_eval/cli.py score /tmp/skill-eval-runs/old:基线 /tmp/skill-eval-runs/new:新版 --out /tmp/skill-eval-runs/report.md
uv run --group dev pytest -q tests
```

被测与评分默认都用 `claude -p`, 用 `--agent-cmd` 与 `--judge-cmd` 换别的命令, `{prompt}` 会被替换成提示词。运行目录放在仓库外, 被测 Agent 只看得到 skill, `source/` 与假 `hxaioa`
