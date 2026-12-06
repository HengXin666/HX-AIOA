import { useSyncExternalStore } from "react";
import { faces } from "../../core/faces";
import { KitAvatar, type KitAvatarSize } from "../kit";

type Props = {
  uid: string;
  name: string;
  /** 调用方手上的账号头像 (成员页, 用户列表) 只是省一次查; 不给也按 uid 取到 */
  avatar?: string | null;
  size?: KitAvatarSize;
  online?: boolean;
  className?: string;
};

/** 画一个人的唯一入口 (#469): 只给 uid, 头像由 faces.person 按账号取 (自己, 群成员, 都没有按批问服务端), 没设画中性人形。 */
export function PersonAvatar({ uid, name, avatar, size, online, className }: Props) {
  const version = () => faces.version;
  useSyncExternalStore((fn) => faces.changed.on(fn), version, version);
  return <KitAvatar face={{ kind: "person", photo: avatar || faces.person(uid) }} name={name} size={size} online={online} className={className} />;
}
