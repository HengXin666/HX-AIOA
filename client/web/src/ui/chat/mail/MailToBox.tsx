import { isMailAddr, type MailDest } from "@hx-aioa/protocol";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Mail } from "lucide-react";
import { useEffect, useState } from "react";
import { loadMailDests } from "../../../core/mail-prefs";

const NOTE = "只发正文, 附件不随信转出; 只能发到在 CF 验证过的地址";

// 详情里 "转发到邮箱" (#2284, 对照安卓 MailActions): 选已验证的目标地址或手填, 只发正文, 附件不随信转出
export function PickMailbox({ onPick, onClose }: { onPick: (email: string) => void; onClose: () => void }) {
  const [dests, setDests] = useState<MailDest[]>([]);
  const [hint, setHint] = useState("");
  const [typed, setTyped] = useState("");
  useEffect(() => {
    loadMailDests()
      .then((r) => {
        setDests(r.dests.filter((d) => d.verified));
        setHint(r.error ?? "");
      })
      .catch((e: Error) => setHint(e.message));
  }, []);
  const addr = typed.trim().toLowerCase();
  const pick = (email: string) => {
    onClose();
    onPick(email);
  };
  return (
    <CommandDialog open onOpenChange={(o) => !o && onClose()} title="转发到邮箱" description={NOTE}>
      <CommandInput placeholder="选已验证的地址, 或输入邮箱..." value={typed} onValueChange={setTyped} />
      <CommandList>
        <CommandEmpty>{hint || "没有已验证的地址, 输入完整邮箱后回车"}</CommandEmpty>
        {isMailAddr(addr) && !dests.some((d) => d.email === addr) && (
          <CommandGroup heading="手填">
            <CommandItem value={addr} onSelect={() => pick(addr)}>
              <Mail />
              发到 {addr}
            </CommandItem>
          </CommandGroup>
        )}
        {dests.length > 0 && (
          <CommandGroup heading="已验证">
            {dests.map((d) => (
              <CommandItem key={d.email} value={d.email} onSelect={() => pick(d.email)}>
                <Mail />
                {d.email}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground">{NOTE}</p>
    </CommandDialog>
  );
}
