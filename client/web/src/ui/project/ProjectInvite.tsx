import type { ProjectView } from "@hx-aioa/protocol";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { projects } from "../../core/projects";
import { inviteText, parseProjectCode, type ProjectInvite } from "../../core/project-invite";
import { createProjectInvite, joinProject } from "./api";
import { KitNameDialog } from "../kit";
import { errText, SettingRow, SettingsGroup } from "./parts";

// 项目邀请码 (#366, 对照安卓 bus/ProjectInvite.kt): 项目设置里生成, 切换项目处凭码加入
export const JOIN_PROJECT_TITLE = "凭邀请码加入项目";

const pad = (n: number) => String(n).padStart(2, "0");
const until = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 项目设置的 "邀请" 一组: 一行生成 hxp_ 码; 码只显示这一次, 弹层里复制整段 (项目 id + 码)。 */
export function InviteGroup({ p, onError }: { p: ProjectView; onError: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<ProjectInvite | null>(null);
  const make = () => {
    if (busy) return;
    setBusy(true);
    void createProjectInvite(p.id)
      .then(
        (inv) => {
          setInvite(inv);
          onError("");
        },
        (e) => onError(errText(e)),
      )
      .finally(() => setBusy(false));
  };
  const text = invite ? inviteText(p.name, invite) : "";
  return (
    <>
      <SettingsGroup title="邀请" icon={<KeyRound />}>
        <SettingRow title="项目邀请码" sub={busy ? "正在生成..." : "生成码发给要加入的人, 邀请制只能凭码进"} onOpen={make} />
      </SettingsGroup>
      <ConfirmDialog
        open={invite !== null}
        onOpenChange={(o) => !o && setInvite(null)}
        title="项目邀请码"
        description={
          invite && (
            <span className="flex flex-col gap-2">
              <span className="rounded-md bg-muted px-3 py-2 font-mono text-xs break-all text-foreground select-all">{text}</span>
              <span>
                {until(invite.expires)} 前有效, 最多 {invite.maxUses} 人使用。码只显示这一次; 对方在切换项目处点 "{JOIN_PROJECT_TITLE}", 粘贴整段即可加入。
              </span>
            </span>
          )
        }
        confirmLabel="复制"
        cancelLabel="关闭"
        onConfirm={() => navigator.clipboard.writeText(text).then(() => toast.success("邀请文字已复制"))}
      />
    </>
  );
}

/** 凭项目邀请码加入: 粘贴整段, 取出项目 id 与码; 加入后进入那个项目。 */
export function JoinProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <KitNameDialog
      open={open}
      onClose={() => onOpenChange(false)}
      title={JOIN_PROJECT_TITLE}
      description="粘贴对方发来的整段, 里面要有 j: 开头的项目 id 和 hxp_ 开头的码"
      placeholder="粘贴对方发来的整段"
      confirm="加入"
      onSubmit={async (text) => {
        const got = parseProjectCode(text);
        if (!got) throw new Error("没认出项目邀请码: 要有 j: 开头的项目 id 和 hxp_ 开头的码");
        const p = await joinProject(got.project, got.code);
        if (p) projects.enter(p.id);
      }}
    />
  );
}
