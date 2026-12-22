import { PATH_BOT_SEND, PATH_CHAT_BOT, PATH_CHAT_BOT_ROTATE, PATH_CHAT_BOTS, PUSH_BOT_NAME_MAX, PUSH_BOT_RATE_PER_MIN, pushBotNameError, type PushBot, type PushBotCreated, type PushBotList } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Megaphone, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, fill } from "../../../core/auth";
import { KitConfirm, KitLoading, KitNotice, KitRow, KitRowGroup } from "../../kit";
import { KitCopy } from "../../kit/feedback";

// 群推送机器人 (#718): 接入弹窗第四块, 只往本群发; 令牌只在新建与轮换那一次显示
const DEFAULT_NAME = "推送机器人";
const MASK = "••••••••";
const SECRET = "AIOA_BOT_TOKEN";

const sendUrl = (bot: string) => `${location.origin}${fill(PATH_BOT_SEND, bot)}`;
const curlOf = (bot: string, token: string) =>
  `curl -fsS -X POST ${sendUrl(bot)} \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"CI","text":"构建失败","level":"warning"}'`;
const actionsOf = (bot: string) =>
  `- name: 推到 AIOA 群\n  if: failure()\n  run: |\n    curl -fsS -X POST ${sendUrl(bot)} \\\n      -H "Authorization: Bearer \${{ secrets.${SECRET} }}" \\\n      -H "Content-Type: application/json" \\\n      -d "{\\"title\\":\\"\${{ github.workflow }}\\",\\"text\\":\\"失败\\",\\"level\\":\\"critical\\",\\"link\\":{\\"url\\":\\"\${{ github.server_url }}/\${{ github.repository }}/actions/runs/\${{ github.run_id }}\\"}}"`;

type Shown = { bot: PushBot; token: string };
type Ask = { kind: "rotate" | "drop"; bot: PushBot } | null;

export function PushBots({ channel }: { channel: string }) {
  const [bots, setBots] = useState<PushBot[] | null>(null);
  const [name, setName] = useState(DEFAULT_NAME);
  const [shown, setShown] = useState<Shown | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = () => api<PushBotList>(fill(PATH_CHAT_BOTS, channel)).then((r) => setBots(r.bots), (e: Error) => (setBots([]), setErr(e.message)));
  useEffect(() => void load(), [channel]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setAsk(null);
    }
  };
  const make = () => act(async () => setShown(await api<PushBotCreated>(fill(PATH_CHAT_BOTS, channel), { method: "POST", body: JSON.stringify({ name: name.trim() }) })));
  const rotate = (b: PushBot) => act(async () => setShown(await api<PushBotCreated>(fill(PATH_CHAT_BOT_ROTATE, channel, b.id), { method: "POST" })));
  const drop = (b: PushBot) => act(async () => (await api(fill(PATH_CHAT_BOT, channel, b.id), { method: "DELETE" }), setShown((s) => (s?.bot.id === b.id ? null : s))));
  const bad = pushBotNameError(name);
  if (!bots) return <KitLoading rows={2} />;
  const example = shown ?? (bots[0] ? { bot: bots[0], token: "<令牌>" } : null);
  return (
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="bots">
      <p className="text-sm text-muted-foreground">建一个推送机器人, 脚本, 定时任务或 GitHub Actions 用一条 POST 就能以它的名字在本群说话。只能往本群发, 不能读, 每分钟最多 {PUSH_BOT_RATE_PER_MIN} 条。</p>
      <KitRowGroup empty="本群还没有推送机器人">
        {bots.map((b) => (
          <KitRow
            key={b.id}
            size="sm"
            icon
            media={<Megaphone />}
            title={b.name}
            sub={<span className="font-mono">{`${b.prefix}${MASK}`}</span>}
            attrs={{ "data-push-bot": b.id }}
            actions={
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsk({ kind: "rotate", bot: b })} data-push-bot-rotate={b.id}>
                  <RefreshCw />
                  轮换令牌
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsk({ kind: "drop", bot: b })} data-push-bot-drop={b.id}>
                  <Trash2 />
                  吊销
                </Button>
              </div>
            }
          />
        ))}
      </KitRowGroup>
      <Field label="名字" error={name && bad ? bad : undefined}>
        <div className="flex gap-2">
          <Input value={name} maxLength={PUSH_BOT_NAME_MAX} onChange={(e) => setName(e.target.value)} data-push-bot-name="" />
          <Button size="sm" disabled={busy || !!bad} onClick={() => void make()} data-push-bot-make="">
            <Plus />
            新建
          </Button>
        </div>
      </Field>
      {shown && (
        <>
          <Field label={`${shown.bot.name} 的令牌`}>
            <KitCopy field mono masked maskPeek={8} value={shown.token} label="复制" data-push-bot-token="" />
          </Field>
          <KitNotice tone="warning">令牌只显示这一次, 现在复制保存好 (如存成仓库 secret {SECRET})。</KitNotice>
        </>
      )}
      {err && <KitNotice tone="danger">{err}</KitNotice>}
      {example && (
        <>
          <Field label="怎么调用">
            <KitCopy field mono multiline value={curlOf(example.bot.id, example.token)} label="复制" data-push-bot-curl="" />
          </Field>
          <Field label="GitHub Actions">
            <KitCopy field mono multiline value={actionsOf(example.bot.id)} label="复制" data-push-bot-actions="" />
          </Field>
          <p className="text-xs text-muted-foreground">可选字段: markdown (代替 text), title, level (info / warning / critical, critical 按需要我提醒), link ({"{"} url, label {"}"})。</p>
        </>
      )}
      <KitConfirm
        open={!!ask}
        onOpenChange={(o) => !o && setAsk(null)}
        title={ask?.kind === "drop" ? `吊销 ${ask.bot.name}?` : `轮换 ${ask?.bot.name ?? ""} 的令牌?`}
        description={ask?.kind === "drop" ? "机器人删掉, 令牌马上失效; 它在群里发过的消息保留。" : "旧令牌马上失效, 用它的脚本要换成新的; 新令牌只显示一次。"}
        action={ask?.kind === "drop" ? "吊销" : "轮换"}
        danger
        onConfirm={() => {
          if (ask) void (ask.kind === "drop" ? drop(ask.bot) : rotate(ask.bot));
        }}
      />
    </div>
  );
}
