import type { DomainView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Plus, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useUser } from "../../app/hooks";
import { nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { addTag, createGroup, deleteGroup, dropTag, joinGroup, leaveGroup, renameTag, useChatOrg } from "../../core/chat-org";
import { findProject, projects } from "../../core/projects";
import { KitInlineEdit, KitNameDialog } from "../kit";
import { domainFaceTarget, PlaceIconPicker } from "../shell/PlaceFace";

// 消息列表上弹出的对话框 (对照安卓 ChatListSheets.kt): 新建群 (建在当前项目, 可带域) / 标签, 加入群, 重命名, 删除群, 退出群, 管理标签; 域在项目设置里管
export type ListDialog =
  | { kind: "newGroup"; domain?: string }
  | { kind: "domainFace"; domain: DomainView }
  | { kind: "newTag"; channel?: string }
  | { kind: "join" }
  | { kind: "rename"; channel: string }
  | { kind: "delete"; channel: string }
  | { kind: "leave"; channel: string }
  | { kind: "tags" };

const TXT_CREATE_FAILED = "建群失败, 稍后再试";
// 标签名重复时 core 返回 false, 换成错误留在输入框下
const must = (ok: boolean) => {
  if (!ok) throw new Error("已有同名标签");
};

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

const nameOf = (channel: string) => {
  const c = chats.meta(channel);
  return c ? titleOf(c) : channel;
};

// active: 当前打开的会话, 退出的正是它时回到列表
export function ListDialogs({ d, active, close }: { d: ListDialog | null; active?: string | null; close: () => void }) {
  const me = useUser()?.id;
  if (!d) return null;
  switch (d.kind) {
    case "newGroup": {
      const { view, current } = projects.snapshot();
      const p = findProject(view, current);
      const where = [p?.name, p?.domains.find((x) => x.id === d.domain)?.name].filter(Boolean).join(" / ");
      return (
        <KitNameDialog
          open
          title={`新建群${where ? ` · ${where}` : ""}`}
          placeholder="例如 新闻"
          description="群建在当前项目里, 项目成员都能看到; 建好后在群资料里接入 Agent, 群号由服务端分配, 改名不影响。"
          onClose={close}
          onSubmit={async (n) => {
            const ch = await createGroup(n, { project: current, ...(d.domain ? { domain: d.domain } : {}) });
            if (!ch) throw new Error(TXT_CREATE_FAILED);
            nav("chat", ch);
          }}
        />
      );
    }
    case "domainFace": {
      const { current } = projects.snapshot();
      return <PlaceIconPicker target={domainFaceTarget({ id: current }, d.domain)} onClose={close} />;
    }
    case "newTag":
      return <KitNameDialog open title="新建标签" placeholder="例如 工作" description="一个会话可以打多个标签, 列表顶部按标签筛选。" onClose={close} onSubmit={(n) => must(addTag(n, d.channel))} />;
    case "rename":
      return null;
    case "join":
      return <JoinDialog close={close} />;
    case "delete":
      return (
        <Confirm
          title={`删除群 "${nameOf(d.channel)}"?`}
          desc="聊天记录, 文件, 接入的 Agent (密钥作废), 插件与待办, 群成员都会删掉, 所有设备同步, 不能恢复。之后再有推送进这个群, 它会重新出现。"
          action="删除"
          close={close}
          run={() => deleteGroup(d.channel)}
        />
      );
    case "leave":
      return (
        <Confirm
          title={`退出群 "${nameOf(d.channel)}"?`}
          desc="退出后收不到这个群的消息, 需要重新被邀请才能回来。"
          action="退出"
          close={close}
          run={async () => {
            if (!me) return;
            await leaveGroup(d.channel, me);
            if (active === d.channel) nav("chat");
          }}
        />
      );
    case "tags":
      return <TagManager close={close} />;
  }
}

function JoinDialog({ close }: { close: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const ch = await joinGroup(text);
      close();
      nav("chat", ch);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>加入群</DialogTitle>
          <DialogDescription>粘贴别人发来的邀请链接或邀请码, 历史消息由云端补。</DialogDescription>
        </DialogHeader>
        <Input autoFocus value={text} placeholder="https://.../join/hxr_... 或 hxr_..." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            取消
          </Button>
          <Button disabled={busy || !text.trim()} onClick={() => void submit()}>
            {busy ? "加入中..." : "加入"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Confirm({ title, desc, action, close, run }: { title: string; desc: string; action: string; close: () => void; run: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{desc}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              run().then(close, (e: unknown) => {
                err(e);
                setBusy(false);
              });
            }}
          >
            {busy ? "正在处理..." : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 管理标签: 看每个标签有几个会话, 改名, 删除 (会话本身不受影响), 新建
function TagManager({ close }: { close: () => void }) {
  const { tags } = useChatOrg();
  const [adding, setAdding] = useState(false);
  if (adding) return <KitNameDialog open title="新建标签" placeholder="例如 工作" onClose={() => setAdding(false)} onSubmit={(n) => must(addTag(n))} />;
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>管理标签</DialogTitle>
          <DialogDescription>右键会话可以打标签; 列表顶部按标签筛选, 只筛当前项目。</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {Object.entries(tags).map(([t, cs]) => (
            <li key={t} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <Tag className="size-4 text-muted-foreground" />
              <KitInlineEdit label="标签名" value={t} onSave={(n) => must(renameTag(t, n))} className="flex-1 truncate" />
              <span className="text-xs text-muted-foreground">{cs.length} 个会话</span>
              <Button size="icon-xs" variant="ghost" aria-label={`删除 ${t}`} onClick={() => dropTag(t)}>
                <Trash2 />
              </Button>
            </li>
          ))}
          {!Object.keys(tags).length && <li className="p-3 text-center text-sm text-muted-foreground">还没有标签</li>}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus />
            新建标签
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

