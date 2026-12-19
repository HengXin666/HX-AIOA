import { GITHUB_QUOTA_FINE, GITHUB_TOKEN_URLS, type GithubBinding } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useUser } from "../../app/hooks";
import { link } from "../../app/router";
import { bindGithub, loadGithubBinding, setGithubShow, unbindGithub } from "../../core/account";
import { EXTERNAL, LOCALE } from "../../core/constants";
import { errText, Group, Row } from "./parts";
import { KitLoading, KitConfirm } from "../kit";


// #189: 每个账号自己接入 GitHub; 令牌只上传一次, 服务端加密存库, 页面只看得到 login
export default function GithubBind({ owner }: { owner: boolean }) {
  const user = useUser();
  const [b, setB] = useState<GithubBinding | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void loadGithubBinding().then(setB, (e) => kitToast.error(errText(e))), []);
  const run = async (p: Promise<GithubBinding>, done: string) => {
    setBusy(true);
    try {
      setB(await p);
      setToken("");
      kitToast.success(done);
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!b) return <KitLoading />;
  return (
    <>
      <Group title="绑定">
        {b.set ? (
          <>
            <Row label="GitHub 账号" value={`@${b.login}`} />
            <Row label="权限" value={b.scopes?.length ? b.scopes.join(", ") : "没有 scope 头 (细粒度或 App 令牌, 权限在 GitHub 上看)"} />
            {b.at && <Row label="绑定时间" value={new Date(b.at).toLocaleString(LOCALE)} />}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{owner ? "还没绑定自己的令牌, 现在用的是部署配置的 GITHUB_TOKEN。" : "还没绑定。绑定后个人信息页会展示你的 GitHub。"}</p>
        )}
        <div className="flex gap-2">
          <Input size="sm" type="password" autoComplete="off" placeholder={b.set ? "粘贴新令牌以更换" : "粘贴 GitHub Personal access token"} value={token} onChange={(e) => setToken(e.target.value)} />
          <Button size="sm" disabled={!token.trim() || busy} onClick={() => void run(bindGithub(token.trim()), "已绑定")}>
            {b.set ? "更换" : "绑定"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          两种令牌都能用 (#780): <a className="underline" href={GITHUB_TOKEN_URLS.fineNew} {...EXTERNAL}>新建细粒度令牌</a>, Repository access 选 {GITHUB_QUOTA_FINE.access}, 仓库权限 {GITHUB_QUOTA_FINE.repo}, 账号权限 {GITHUB_QUOTA_FINE.account} (读 Actions 额度要它); 或 <a className="underline" href={GITHUB_TOKEN_URLS.classicNew} {...EXTERNAL}>新建经典令牌</a>, 勾 repo 与 user。令牌加密存在服务端, 之后谁都看不到明文。
        </p>
      </Group>
      {b.set && (
        <Group title="展示">
          <Label className="flex items-center justify-between gap-2 text-sm text-foreground">
            在个人信息页展示 GitHub
            <Switch size="sm" checked={b.show} disabled={busy} onCheckedChange={(v) => void run(setGithubShow(v), v ? "已开启展示" : "已关闭展示")} />
          </Label>
          {user && (
            <a className="text-xs text-muted-foreground underline" href={link("me", "profile", user.id)}>
              看看我的个人信息页
            </a>
          )}
          <KitConfirm
            trigger={<Button size="sm" variant="outline">解绑</Button>}
            title="解绑 GitHub?"
            description={owner ? "解绑后回到部署配置的 GITHUB_TOKEN (如果有)。" : "解绑后个人信息页不再展示 GitHub。"}
            action="解绑"
            danger
            onConfirm={() => run(unbindGithub(), "已解绑")}
          />
        </Group>
      )}
    </>
  );
}
