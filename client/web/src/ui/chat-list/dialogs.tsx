import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Plus, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { nav } from "../../app/router";
import { chats, titleOf } from "../../core/chats";
import { addFolder, addTag, createGroup, deleteGroup, dropTag, joinGroup, moveTo, removeFolder, useChatOrg } from "../../core/chat-org";

// 消息列表上弹出的对话框 (对照安卓 ChatListSheets.kt): 新建群 / 域 / 标签, 加入群, 重命名, 删除群 / 域, 管理标签
export type ListDialog =
  | { kind: "newGroup" }
  | { kind: "newFolder"; move?: string }
  | { kind: "newTag"; channel?: string }
  | { kind: "join" }
  | { kind: "rename"; channel: string }
  | { kind: "delete"; channel: string }
  | { kind: "dropFolder"; name: string }
  | { kind: "tags" };

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));

export function ListDialogs({ d, close }: { d: ListDialog | null; close: () => void }) {
  if (!d) return null;
  switch (d.kind) {
    case "newGroup":
      return (
        <NameDialog
          title="新建群"
          hint="例如 新闻"
          desc="建好后在群资料里接入 Agent; 群号由服务端分配, 改名不影响; 推送时 channel 写群号或群名都会进这个群。"
          close={close}
          ok={async (n) => {
            const ch = await createGroup(n);
            if (ch) nav("chat", ch);
            return Boolean(ch);
          }}
        />
      );
    case "newFolder":
      return (
        <NameDialog
          title={d.move ? "新建域并移入" : "新建域"}
          hint="例如 开发"
          desc="域把几个群收成一行, 点开再看; 只影响显示, 其它设备同步。"
          close={close}
          ok={(n) => {
            const ok = addFolder(n);
            if (ok && d.move) moveTo(d.move, n.trim());
            return ok;
          }}
        />
      );
    case "newTag":
      return <NameDialog title="新建标签" hint="例如 工作" desc="一个会话可以打多个标签, 列表顶部按标签筛选。" close={close} ok={(n) => addTag(n, d.channel)} />;
    case "rename": {
      const c = chats.meta(d.channel);
      return (
        <NameDialog
          title="群名称"
          hint={d.channel}
          initial={c ? titleOf(c) : ""}
          close={close}
          ok={async (n) => {
            await chats.patch(d.channel, { title: n.trim() || d.channel });
            return true;
          }}
        />
      );
    }
    case "join":
      return <JoinDialog close={close} />;
    case "delete":
      return (
        <Confirm
          title={`删除群 "${chats.meta(d.channel) ? titleOf(chats.meta(d.channel)!) : d.channel}"?`}
          desc="聊天记录, 文件, 接入的 Agent (密钥作废), 插件与待办, 群成员都会删掉, 所有设备同步, 不能恢复。之后再有推送进这个群, 它会重新出现。"
          action="删除"
          close={close}
          run={() => deleteGroup(d.channel)}
        />
      );
    case "dropFolder":
      return <Confirm title={`删除域 "${d.name}"?`} desc="域里的群会回到列表, 消息不受影响。" action="删除" close={close} run={async () => removeFolder(d.name)} />;
    case "tags":
      return <TagManager close={close} />;
  }
}

function NameDialog({ title, hint, desc, initial = "", close, ok }: { title: string; hint: string; desc?: string; initial?: string; close: () => void; ok: (name: string) => boolean | Promise<boolean> }) {
  const [name, setName] = useState(initial);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      if (await ok(name)) close();
      else setBad(true);
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {desc && <DialogDescription>{desc}</DialogDescription>}
        </DialogHeader>
        <Input
          autoFocus
          value={name}
          placeholder={hint}
          aria-invalid={bad}
          onChange={(e) => {
            setName(e.target.value);
            setBad(false);
          }}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void submit()}
        />
        {bad && <p className="text-xs text-destructive">名字为空或已存在</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            取消
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void submit()}>
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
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

// 管理标签: 看每个标签有几个会话, 删除 (会话本身不受影响), 新建
function TagManager({ close }: { close: () => void }) {
  const { tags } = useChatOrg();
  const [adding, setAdding] = useState(false);
  if (adding) return <NameDialog title="新建标签" hint="例如 工作" close={() => setAdding(false)} ok={(n) => addTag(n)} />;
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>管理标签</DialogTitle>
          <DialogDescription>右键会话可以打标签, 也可以把会话拖到顶部的标签上。</DialogDescription>
        </DialogHeader>
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {Object.entries(tags).map(([t, cs]) => (
            <li key={t} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <Tag className="size-4 text-muted-foreground" />
              <span className="flex-1 truncate">{t}</span>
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

