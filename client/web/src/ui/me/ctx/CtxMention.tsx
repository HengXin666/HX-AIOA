import { CTX_MENTION_MODES, type CtxGrant, type CtxMentionMode } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Field } from "@hx/ui/ui/field";
import { ChevronDown, UserPlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUser } from "../../../app/hooks";
import { ctx } from "../../../core/ctx";
import { KitPeoplePicker } from "../../kit";
import { usePeople } from "../../people/use-people";
import { errText } from "../parts";
import { MENTION_HINT, MENTION_LABEL, mentionLabel, mentionOf } from "./ctx-model";

export type MentionValue = { mode: CtxMentionMode; users: readonly string[] };

/** 账号 id → 显示名: 能搜到的人加上我自己, 不认识的给原 id。 */
export function useNameOf(): (id: string) => string {
  const { people } = usePeople();
  const me = useUser();
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);
  return useCallback((id: string) => (id === me?.id ? (me.display ?? id) : (byId.get(id) ?? id)), [byId, me]);
}

/** 谁能 @: 三档菜单; 选 "指定成员" 直接打开找人弹层, 颁发者总在内所以不列自己。 */
export function MentionField({ value, onChange, error }: { value: MentionValue; onChange: (v: MentionValue) => void; error?: string }) {
  const { people, scope } = usePeople();
  const nameOf = useNameOf();
  const [picking, setPicking] = useState(false);
  const pick = (mode: string) => {
    if (mode === "list") setPicking(true);
    else onChange({ mode: mode as CtxMentionMode, users: [] });
  };
  return (
    <Field label="谁能 @" description={MENTION_HINT[value.mode]} error={error}>
      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="min-w-0 flex-1 justify-between font-normal" data-ctx-mention="">
              <span className="truncate">{mentionLabel(mentionOf(value.mode, value.users), nameOf)}</span>
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
            <DropdownMenuRadioGroup value={value.mode} onValueChange={pick}>
              {CTX_MENTION_MODES.map((m) => (
                <DropdownMenuRadioItem key={m} value={m} className="flex-col items-start gap-0.5" onSelect={() => m === "list" && value.mode === "list" && setPicking(true)}>
                  <span>{MENTION_LABEL[m]}</span>
                  <span className="text-xs text-muted-foreground">{MENTION_HINT[m]}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {value.mode === "list" && (
          <Button variant="outline" size="icon" aria-label="改名单" onClick={() => setPicking(true)}>
            <UserPlus />
          </Button>
        )}
      </div>
      <KitPeoplePicker
        open={picking}
        onOpenChange={setPicking}
        title="谁能 @ 这个机器人"
        people={people}
        scope={scope}
        initialPicked={value.users}
        confirmText={(n) => (n ? `选定 ${n} 人` : "选定")}
        onDone={(ids) => onChange({ mode: "list", users: ids })}
      />
    </Field>
  );
}

/** 令牌行 ⋯ 里的 "改谁能 @": 立刻生效 (PATCH), 失败留在弹层里。 */
export function MentionDialog({ grant, onClose }: { grant: CtxGrant | null; onClose: () => void }) {
  const [value, setValue] = useState<MentionValue>({ mode: "self", users: [] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!grant) return;
    setValue({ mode: grant.mention?.mode ?? "self", users: grant.mention?.users ?? [] });
    setErr("");
  }, [grant]);
  const save = async () => {
    if (!grant) return;
    if (value.mode === "list" && !value.users.length) return setErr("指定成员至少选一个人");
    setBusy(true);
    try {
      await ctx.patchGrant(grant.id, { mention: mentionOf(value.mode, value.users) });
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={grant !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>改谁能 @ {grant?.name}</DialogTitle>
          <DialogDescription>保存后立刻生效; 不在名单里的人 @ 它静默不触发。</DialogDescription>
        </DialogHeader>
        <MentionField value={value} onChange={setValue} error={err} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
