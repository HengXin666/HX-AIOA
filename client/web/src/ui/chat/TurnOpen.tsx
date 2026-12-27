import { CLOUD_AGENT_PLUGIN, PATH_CHAT_TURN_RECORD, POINT_TURN_OPEN_CONV, TURN_OPEN_LABEL, TURN_RECORD_ONLY_LINK, TURN_RECORD_ONLY_Q, navHref, turnConvPath, turnOpenDenied, type CtxChatBot, type TurnRecord } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { useUser } from "../../app/hooks";
import { NavLink } from "../../app/nav-link";
import { api, fill } from "../../core/auth";
import { useChatBots } from "../../core/ctx";
import { kitToast } from "../kit";

// 回合卡在哪个群, 谁发的 (消息行给): 找得到外接 Agent 才有这个键, 定时巡群 (agent: 来源) 没有
export type TurnAt = { channel: string; source: string };
const NO_LINK = "这一回合没有可打开的对话";
const linkCache = new Map<string, string>();

/** 链接以服务端为准 (#2153): 执行记录接口 only=link, 只给接入人; 拿到的记在本页内存, 同一回合不再问。 */
async function loadHref(channel: string, seq: number): Promise<string> {
  const key = `${channel}/${seq}`;
  const hit = linkCache.get(key);
  if (hit !== undefined) return hit;
  const r = await api<TurnRecord>(`${fill(PATH_CHAT_TURN_RECORD, channel, String(seq))}?${TURN_RECORD_ONLY_Q}=${TURN_RECORD_ONLY_LINK}`);
  const href = r.link ? navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, path: turnConvPath(r.link) }) : "";
  linkCache.set(key, href);
  return href;
}

/** 接入人打开; 别人置灰写原因 (对话在接入人的网关账号里)。 */
export function turnOpenState(bot: CtxChatBot | undefined, me: string | undefined): { show: boolean; mine: boolean; why: string } {
  if (!bot?.target) return { show: false, mine: false, why: "" };
  const mine = bot.issuer.id === me;
  return { show: true, mine, why: mine ? "" : turnOpenDenied(bot.issuer.name) };
}

/**
 * 切点 ui.chat.turn.open-conv 的 core (#2153): 回合卡卡尾的 "打开对话", 新标签页开云 Agent 页, 选好 网关 → 账号 → 这一回合的会话并高亮这一回合。
 * 悬停 / 聚焦时先问一次链接, 拿到后就是真链接 (中键 / Ctrl 点交给浏览器); 还没拿到就点了, 等到再开新标签页。
 */
export function TurnOpenConv({ at, src }: { at: TurnAt; src: number }) {
  const me = useUser();
  const bot = useChatBots(at.channel)?.find((b) => b.id === at.source);
  const [href, setHref] = useState(() => linkCache.get(`${at.channel}/${src}`) ?? "");
  const st = turnOpenState(bot, me?.id);
  if (!st.show) return null;
  const icon = <ExternalLink aria-hidden className="size-3" />;
  if (!st.mine)
    return (
      <span title={st.why} className="ml-auto" data-point={POINT_TURN_OPEN_CONV} data-turn-open="denied">
        <Button type="button" size="xs" variant="ghost" disabled aria-label={`${TURN_OPEN_LABEL}: ${st.why}`}>
          {icon}
          {TURN_OPEN_LABEL}
        </Button>
      </span>
    );
  if (href)
    return (
      <Button asChild size="xs" variant="ghost" className="ml-auto" data-point={POINT_TURN_OPEN_CONV} data-turn-open="">
        <NavLink href={href} newTab>
          {icon}
          {TURN_OPEN_LABEL}
        </NavLink>
      </Button>
    );
  const prefetch = () => void loadHref(at.channel, src).then(setHref, () => undefined);
  const open = () =>
    void loadHref(at.channel, src).then(
      (h) => (setHref(h), h ? void window.open(h, "_blank", "noopener") : kitToast.error(NO_LINK)),
      (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e)),
    );
  return (
    <Button type="button" size="xs" variant="ghost" className="ml-auto" onPointerEnter={prefetch} onFocus={prefetch} onClick={open} data-point={POINT_TURN_OPEN_CONV} data-turn-open="">
      {icon}
      {TURN_OPEN_LABEL}
    </Button>
  );
}
