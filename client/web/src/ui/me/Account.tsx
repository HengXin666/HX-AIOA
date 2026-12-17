import type { Me } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useUser } from "../../app/hooks";
import { logout } from "../../core/auth";
import { changePassword, dropDevice, loadMe, patchMe } from "../../core/account";
import { saveFace } from "../../core/face-save";
import { useCached } from "../../core/cache";
import { LOCALE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { PersonAvatarEdit } from "../people/PersonAvatar";
import { errText, Group, Row } from "./parts";
import { KitLoading, KitConfirm, KitEntityHead, KitInlineEdit, KIT_ENTITY_FACE } from "../kit";

const MIN_PASSWORD = 8;

// 账号 (对照安卓 me-account): 资料头 (KitEntityHead, 昵称就地改, #535), 改密码, 登录设备
export default function Account() {
  const user = useUser();
  const [me, setMe] = useCached<Me | null>("me", null);
  const reload = () => void loadMe().then(setMe).catch((e) => kitToast.error(errText(e)));
  useEffect(reload, []);
  if (!user) return null;
  return (
    <>
      <Profile />
      <Password />
      <Group title="登录设备">
        {!me && <KitLoading />}
        {me?.devices.map((d) => (
          <div key={d.id} className="flex items-center gap-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate text-foreground">
                {d.name || d.platform} {d.current && <span className="text-xs text-success">本机</span>}
              </p>
              <p className="text-xs text-muted-foreground">
                {new Date(d.created).toLocaleDateString(LOCALE)} 登录 · {shortTime(d.seen)} 活跃
              </p>
            </div>
            {!d.current && (
              <KitConfirm
                trigger={<Button size="sm" variant="ghost">下线</Button>}
                title={`让 ${d.name || d.platform} 下线?`}
                description="这台设备需要重新登录。"
                action="下线"
                danger
                onConfirm={() => dropDevice(d.id).then(reload)}
              />
            )}
          </div>
        ))}
      </Group>
      <Button variant="outline" onClick={() => void logout()}>
        <LogOut />
        退出登录
      </Button>
    </>
  );
}

function Profile() {
  const user = useUser()!;
  return (
    <Group title="资料">
      <KitEntityHead
        avatar={<PersonAvatarEdit uid={user.id} name={user.display} size={KIT_ENTITY_FACE.card} label="我的头像" onSave={(img) => saveFace({ kind: "account" }, img)} />}
        name={<KitInlineEdit value={user.display} label="昵称" onSave={(v) => patchMe({ display: v })} />}
        sub={`@${user.name}`}
      />
      <Row label="身份" value={user.role === "owner" ? "主人" : user.role === "admin" ? "管理员" : "成员"} />
    </Group>
  );
}

function Password() {
  const [old, setOld] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = old && next.length >= MIN_PASSWORD;
  const submit = async () => {
    setBusy(true);
    try {
      await changePassword(old, next);
      kitToast.success("密码已改, 其他设备需要重新登录");
      setOld("");
      setNext("");
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="改密码">
      <Input size="sm" type="password" autoComplete="current-password" placeholder="旧密码" value={old} onChange={(e) => setOld(e.target.value)} />
      <Input size="sm" type="password" autoComplete="new-password" placeholder={`新密码 (至少 ${MIN_PASSWORD} 位)`} value={next} onChange={(e) => setNext(e.target.value)} />
      <Button size="sm" disabled={!ok || busy} onClick={() => void submit()}>
        改密码
      </Button>
    </Group>
  );
}
