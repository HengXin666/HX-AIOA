import { type CloudMedia, type CloudMessageBlock, cloudMediaIsImage, isCloudMediaHubUrl } from "@hx-aioa/protocol";
import { AgentParts, AgentProvider, type AgentPart, type ToolStatus } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { CheckSquare, Copy, Forward, MessageSquareReply } from "lucide-react";
import { type MouseEvent, memo, useState } from "react";
import { kitCopy, kitToast } from "../kit/feedback";
import { hubBlob, MEDIA_GONE } from "../../core/hubmedia";
import { fullTime, useChatTimeAbsolute } from "../../core/plugin-ext";
import { shortTime } from "../ChatList";
import { chatAvatarPx, ChatRow, type RowAction } from "../chat-view";
import { useChatLook } from "../../core/appearance";
import { MediaLink, MediaViewer, richText, sizeText } from "../MessageParts";
import { PersonAvatar } from "../people/PersonAvatar";
import { remarkSoftBreaks } from "../../agentgui/softbreaks";
import { AccountAvatar } from "./Avatar";
import type { CaRow } from "./chatRows";
import { TXT_CA_WORKING } from "./constants";

// 回复里段内单个换行照写的分行 (#1822), 同群聊 MessageText
const MD = { remarkPlugins: [remarkSoftBreaks] };
const TOOL_STATUS: Record<"running" | "done" | "error", ToolStatus> = { running: "running", done: "success", error: "error" };

// 回复块 -> HX-UI Agent 部件, 交给 DSH 行画: 工作中的状态 (思考 / 搜索 / 写作) 是一段思考, 其他状态与错误是提示行
function caParts(blocks: readonly CloudMessageBlock[], id: string, streaming: boolean): AgentPart[] {
  return blocks.map((b, i): AgentPart => {
    const pid = `${id}.${i}`;
    switch (b.type) {
      case "markdown":
        return { type: "text", id: pid, text: b.text, streaming };
      case "tool":
        return { type: "tool", id: pid, call: { id: pid, name: b.name, status: TOOL_STATUS[b.status], ...(b.summary ? { output: b.summary } : {}) } };
      case "status":
        if (b.state === "working") return { type: "reasoning", id: pid, text: b.text || TXT_CA_WORKING, streaming };
        return { type: "notice", id: pid, kind: "info", text: b.text ? `${b.state} · ${b.text}` : b.state };
      case "error":
        return { type: "notice", id: pid, kind: "error", text: b.text };
    }
  });
}

// 没说清类型的 Hub 附件: 先取回看响应类型, 是图片就进查看器, 否则存到本机 (已不在点击当下, 不能再开新标签)
const UNKNOWN_TYPE = /^(application\/octet-stream)?$/i;
const bareType = (mime?: string) => (mime ?? "").split(";")[0]!.trim();

async function probeHub(url: string, name: string, view: () => void): Promise<void> {
  const blob = await hubBlob(url);
  if (!blob) throw new Error(MEDIA_GONE);
  const type = (await (await fetch(blob)).blob()).type;
  if (type.startsWith("image/")) return view();
  const a = document.createElement("a");
  a.href = blob;
  a.download = name;
  a.click();
}

// 云端附件: 群聊同款缩略图 / 文件卡; 图片 (kind, 类型或扩展名任一认出) 点开进查看器 (缩放平移, 右上可新标签打开),
// 文件点开新标签页, 类型不明的 Hub 附件按响应类型决定; 没有地址或代理取不到时如实说
export function CloudMediaView({ x }: { x: CloudMedia }) {
  const [view, setView] = useState(false);
  const image = cloudMediaIsImage(x.kind, x.mime ?? "", [x.name ?? ""]);
  const sub = [x.mime, x.size === undefined ? "" : sizeText(x.size), x.url ? "" : MEDIA_GONE].filter(Boolean).join(" · ");
  const name = x.name || (image ? "图片" : "文件");
  const link = <MediaLink image={image} name={name} url={x.url} sub={sub} />;
  const probe = !image && x.url && isCloudMediaHubUrl(x.url) && UNKNOWN_TYPE.test(bareType(x.mime)) ? x.url : null;
  if (!x.url || (!image && !probe)) return link;
  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (probe) void probeHub(probe, name, () => setView(true)).catch((err: Error) => kitToast.error(err.message));
    else setView(true);
  };
  // 查看器放在拦截外面: 弹层经 portal 但 React 事件仍按组件树冒泡, 放里面会被这里吞掉点击
  return (
    <>
      <span className="contents" onClickCapture={onClick}>
        {link}
      </span>
      {view && <MediaViewer url={x.url} name={name} onClose={() => setView(false)} />}
    </>
  );
}

export type CaRowActions = {
  onReply: (r: CaRow) => void;
  onForward: (r: CaRow) => void;
  onSelect: (r: CaRow) => void;
};

type Props = {
  r: CaRow;
  agent: string;
  accountId: string;
  myId: string;
  myName: string;
  act: CaRowActions;
  selecting: boolean;
  selected: boolean;
};

/**
 * 云 Agent 对话的一行: 群聊同款消息行 (chat-view/ChatRow), 操作是群聊的子集 (回复, 复制, 转发, 多选; 上游没有撤回 / 删除 / 收藏)。
 * 用户的按纯文本画 (链接可点, 同群聊); Agent 的块转成 Agent 部件, 由 HX-UI 的 DSH 行画 (正文, 思考, 工具分组, 提示); 临时气泡只给复制, 带 "生成中"。
 */
export const CaMessageRow = memo(function CaMessageRow({ r, agent, accountId, myId, myName, act, selecting, selected }: Props) {
  const absolute = useChatTimeAbsolute();
  const look = useChatLook();
  // Multica 排法所有人靠左, 自己的也写名字; QQ 排法自己的靠右不写名字
  const flat = look !== "qq";
  const px = chatAvatarPx(look);
  const copy = () => void kitCopy(r.text);
  const copyA: RowAction = { id: "copy", label: "复制", icon: <Copy />, run: copy };
  const reply: RowAction = { id: "reply", label: "回复", icon: <MessageSquareReply />, run: () => act.onReply(r) };
  const fwd: RowAction = { id: "fwd", label: "转发", icon: <Forward />, run: () => act.onForward(r) };
  const menu: RowAction[] = r.temp ? [copyA] : [copyA, fwd, reply, { id: "select", label: "多选", icon: <CheckSquare />, run: () => act.onSelect(r) }];
  const quick: RowAction[] = r.temp ? [copyA] : [reply, copyA, fwd];
  // 只有附件 (没有正文与块) 时附件直接放, 不套空气泡; 否则附件在气泡下方, 同群聊
  const bare = !(r.mine ? r.text : r.blocks.length) && r.media.length > 0;
  const media = r.media.length > 0 && (
    <div className={`flex flex-col gap-1 ${r.mine && !flat ? "items-end" : "items-start"}`}>
      {r.media.map((x, i) => (
        <CloudMediaView key={i} x={x} />
      ))}
    </div>
  );
  return (
    <ChatRow
      id={`ca-${r.id}`}
      mine={r.mine}
      head={r.head}
      avatar={r.mine ? <PersonAvatar uid={myId} name={myName} size={px} /> : <AccountAvatar accountId={accountId} mood={r.temp ? "working" : "idle"} size={px} />}
      meta={
        <>
          {(flat || !r.mine) && <span className="aioa-msg-name">{r.mine ? myName : agent}</span>}
          <span title={flat ? fullTime(r.ts) : undefined}>{absolute ? fullTime(r.ts) : shortTime(r.ts)}</span>
        </>
      }
      quote={r.quote && <span className="line-clamp-2 opacity-80">{r.quote}</span>}
      plain={r.mine}
      badge={
        r.temp && (
          <Badge variant="outline" dot="info" live>
            生成中
          </Badge>
        )
      }
      bare={bare}
      after={!bare && media}
      quick={quick}
      menu={menu}
      selecting={selecting && !r.temp}
      selected={selected}
      onToggle={() => !r.temp && act.onSelect(r)}
    >
      {bare ? (
        media
      ) : r.mine ? (
        richText(r.text)
      ) : (
        <AgentProvider markdown={MD}>
          <AgentParts parts={caParts(r.blocks, r.id, r.temp)} streaming={r.temp} grouped={!r.temp} className="min-w-0" />
        </AgentProvider>
      )}
    </ChatRow>
  );
});
