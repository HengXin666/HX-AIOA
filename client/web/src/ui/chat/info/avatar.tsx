import type { ReactNode } from "react";
import { toast } from "sonner";
import { chats } from "../../../core/chats";
import { AvatarEdit } from "../AvatarEdit";

// 更换群头像 (#416, 对照安卓 GroupHead "点头像更换"): 上传后改群资料
export function GroupAvatar({ channel, edit, children }: { channel: string; edit: boolean; children: ReactNode }) {
  if (!edit) return <>{children}</>;
  return (
    <AvatarEdit
      label="更换群头像"
      desc="拖动与缩放选好范围, 所有成员都会看到新头像。"
      onSaved={async (id) => {
        await chats.patch(channel, { avatar: id });
        toast.success("群头像已更新");
      }}
    >
      {children}
    </AvatarEdit>
  );
}
