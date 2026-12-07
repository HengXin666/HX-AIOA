import { SHARE_ROLE_LABEL, type ShareRole, type ShareSheet as Sheet, type ShareView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { TXT_LOADING } from "../../core/constants";
import { shares, type ShareTarget } from "../../core/shares";
import { PersonAvatar } from "../people/PersonAvatar";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 内核共享面板 (#204, 对照安卓 share/ShareSheet.kt): 全部插件共用这一个。选资源, 选本部署的账号, 选角色 (只列该类型声明的),
 * 下面是这个资源现有成员 (改角色, 移除)。插件只能请求打开它, 不能自己发邀请。挂在 App 根上, 听 shares.sheet。
 */
export function ShareSheetHost() {
  const [target, setTarget] = useState<ShareTarget | null>(null);
  useEffect(() => shares.sheet.on(setTarget), []);
  return target ? <ShareDialog target={target} onClose={() => setTarget(null)} /> : null;
}

function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [rid, setRid] = useState(target.rid ?? "");
  const [role, setRole] = useState<ShareRole | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const reload = () =>
    shares.loadSheet(target.plugin, target.type).then(
      (s) => {
        setSheet(s);
        setRid((r) => r || s.resources[0]?.rid || "");
        setRole((r) => r ?? s.roles[s.roles.length - 1] ?? null);
      },
      (e: unknown) => toast.error(`打不开共享面板: ${errText(e)}`),
    );
  useEffect(() => void reload(), [target.plugin, target.type]);
  const members = (sheet?.members ?? []).filter((m) => m.rid === rid);
  const taken = new Set(members.map((m) => m.member));
  const people = (sheet?.people ?? []).filter((p) => !taken.has(p.id) && (!q || `${p.name} ${p.display}`.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id: string) => setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const send = async () => {
    if (!sheet || !role || !rid) return;
    setBusy(true);
    for (const member of picked) {
      try {
        await shares.invite({ plugin: sheet.plugin, type: sheet.type, rid, member, role });
      } catch (e) {
        toast.error(`没邀请上: ${errText(e)}`);
      }
    }
    setBusy(false);
    setPicked([]);
    toast.success("邀请已发出, 对方接受后生效");
    void reload();
  };
  const act = (p: Promise<unknown>) => p.then(reload, (e: unknown) => toast.error(errText(e)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>共享{sheet ? sheet.label : ""}</DialogTitle>
          <DialogDescription>数据仍归你, 只给你选的人看或改; 随时可以撤销。</DialogDescription>
        </DialogHeader>
        {!sheet && <p className="text-sm text-muted-foreground">{TXT_LOADING}</p>}
        {sheet && !sheet.resources.length && <p className="text-sm text-muted-foreground">还没有可共享的{sheet.label}</p>}
        {sheet && sheet.resources.length > 0 && (
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            <Select value={rid} onValueChange={setRid}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sheet.resources.map((r) => (
                  <SelectItem key={r.rid} value={r.rid}>
                    {r.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ToggleGroup type="single" variant="outline" size="sm" value={role ?? ""} onValueChange={(v) => v && setRole(v as ShareRole)}>
              {sheet.roles.map((r) => (
                <ToggleGroupItem key={r} value={r}>
                  {SHARE_ROLE_LABEL[r]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Input placeholder="搜索账号" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {people.map((p) => (
                <button key={p.id} type="button" className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => toggle(p.id)}>
                  <PersonAvatar uid={p.id} avatar={p.avatar} name={p.display} size="sm" />
                  <span className="flex-1">{p.display}</span>
                  {picked.includes(p.id) && <Check className="size-4 text-primary" />}
                </button>
              ))}
              {!people.length && <p className="px-2 py-1 text-xs text-muted-foreground">没有可邀请的账号</p>}
            </div>
            <Button disabled={!picked.length || !role || busy} onClick={() => void send()}>
              邀请 {picked.length ? `${picked.length} 人` : ""}
            </Button>
            <MemberList members={members} roles={sheet.roles} onRole={(m, r) => act(shares.setRole(m, r))} onDrop={(m) => act(shares.drop(m))} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MemberList({ members, roles, onRole, onDrop }: { members: ShareView[]; roles: ShareRole[]; onRole: (m: ShareView, r: ShareRole) => void; onDrop: (m: ShareView) => void }) {
  if (!members.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">已共享给</span>
      {members.map((m) => (
        <div key={m.member} className="flex items-center gap-2 text-sm">
          <span className="flex-1">
            {m.memberName}
            {m.state === "pending" && <span className="ml-1 text-xs text-muted-foreground">待接受</span>}
          </span>
          {roles.length > 1 ? (
            <ToggleGroup type="single" variant="outline" size="sm" value={m.role} onValueChange={(v) => v && v !== m.role && onRole(m, v as ShareRole)}>
              {roles.map((r) => (
                <ToggleGroupItem key={r} value={r}>
                  {SHARE_ROLE_LABEL[r]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : (
            <span className="text-xs text-muted-foreground">{SHARE_ROLE_LABEL[m.role]}</span>
          )}
          <Button size="icon-xs" variant="ghost" aria-label="移除" onClick={() => onDrop(m)}>
            <X />
          </Button>
        </div>
      ))}
    </div>
  );
}
