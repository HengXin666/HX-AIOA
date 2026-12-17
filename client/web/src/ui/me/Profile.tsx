import type { UserProfile } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useUser } from "../../app/hooks";
import { link } from "../../app/router";
import { loadProfile } from "../../core/account";
import { LOCALE } from "../../core/constants";
import { useCached } from "../../core/cache";
import { saveFace } from "../../core/face-save";
import { PersonAvatarEdit, PersonAvatar } from "../people/PersonAvatar";
import { KitEntityHead, KIT_ENTITY_FACE, KitLoading } from "../kit";
import { errText, Group, Row } from "./parts";

const ROLE: Record<string, string> = { owner: "主人", admin: "管理员", member: "成员" };

// #189: 个人信息页 (#/me/profile/<账号>), 不带账号时看自己; GitHub 是第一块
export default function Profile({ arg }: { owner: boolean; arg?: string }) {
  const me = useUser();
  const id = arg || me?.id || "";
  const [p, setP] = useCached<UserProfile | null>(`profile:${id}`, null);
  const [err, setErr] = useState("");
  useEffect(() => {
    setErr("");
    if (id) void loadProfile(id).then(setP, (e) => setErr(errText(e)));
  }, [id]);
  if (err) return <p className="text-sm text-destructive">{err}</p>;
  if (!p) return <KitLoading />;
  const gh = p.github;
  return (
    <>
      <KitEntityHead
        size="page"
        avatar={<PersonAvatarEdit uid={p.user.id} avatar={p.user.id === me?.id ? undefined : p.user.avatar} name={p.user.display} size={KIT_ENTITY_FACE.page} onSave={p.user.id === me?.id ? (img) => saveFace({ kind: "account" }, img) : undefined} />}
        name={p.user.display}
        sub={`@${p.user.name}`}
        action={<Badge variant="secondary">{ROLE[p.user.role] ?? p.user.role}</Badge>}
      />
      <Group title="资料">
        <Row label="加入时间" value={new Date(p.user.created).toLocaleDateString(LOCALE)} />
      </Group>
      <Group title="GitHub">
        {!gh && (
          <p className="text-sm text-muted-foreground">
            {p.self ? (
              <>
                还没展示 GitHub, 去 <a className="underline" href={link("me", "github")}>绑定</a>。
              </>
            ) : (
              "没有公开 GitHub。"
            )}
          </p>
        )}
        {gh && (
          <>
            <a href={gh.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 hover:opacity-80">
              {gh.avatar && <img src={gh.avatar} alt="" className="size-10 rounded-full" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{gh.name || gh.login}</span>
                <span className="block truncate text-xs text-muted-foreground">@{gh.login}</span>
              </span>
            </a>
            {gh.bio && <p className="text-sm text-foreground">{gh.bio}</p>}
            <Row label="公开仓库 · 关注者 · 关注" value={`${gh.publicRepos} · ${gh.followers} · ${gh.following}`} />
            {gh.repos.length > 0 && <h4 className="pt-1 text-xs text-muted-foreground">最近推送</h4>}
            {gh.repos.map((r) => (
              <a key={r.repo} href={r.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg px-1 py-1 text-sm hover:bg-muted">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-foreground">{r.repo}</span>
                  {r.description && <span className="block truncate text-xs text-muted-foreground">{r.description}</span>}
                </span>
                {r.language && <span className="text-xs text-muted-foreground">{r.language}</span>}
                <span className="flex items-center gap-0.5 text-xs text-muted-foreground [&_svg]:size-3">
                  <Star />
                  {r.stars}
                </span>
              </a>
            ))}
          </>
        )}
      </Group>
    </>
  );
}
