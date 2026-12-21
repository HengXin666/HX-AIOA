import { type BgmStatus, PATH_BGM_OAUTH_CALLBACK } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CircleCheck, ExternalLink, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../core/auth";
import { KitActions, KitError, KitLoading, KitPage, KitQuiet } from "../kit";
import { APP_WAIT_MS, appLinkOf, type BgmCallback, type CallbackFail, cleanSearch, failOf, pluginHash } from "./oauth-model";

type Phase = { k: "app" } | { k: "choose" } | { k: "working" } | { k: "done"; user: string } | { k: "fail"; fail: CallbackFail };

/** 回番剧记录: 换掉地址里的回调参数, 落到插件页。 */
const backToPlugin = () => location.replace(`${location.pathname}${cleanSearch(location.search)}${pluginHash}`);

/**
 * bgm 授权回调页 (#931): bgm 跳回 BGM_REDIRECT_URI (Web 根地址 ?bgm=callback) 后, 用当前登录态把 code 与 state 交给服务端完成连接。
 * 手机先用深链交给 App (App 用自己的登录态完成并打开番剧记录); 页面还在前台就说明没跳回去, 给 "在浏览器里完成" 兜底。
 */
export function BgmOAuthCallback({ cb, phone, tryApp = true }: { cb: BgmCallback; phone: boolean; tryApp?: boolean }) {
  const [phase, setPhase] = useState<Phase>(() => ("error" in cb ? { k: "fail", fail: { title: "没有拿到授权", reason: cb.error, again: true } } : { k: phone ? (tryApp ? "app" : "choose") : "working" }));
  const sent = useRef(false);

  const finish = async () => {
    if ("error" in cb || sent.current) return;
    // state 一次性: 同一次回调只交一次, 交完就把参数从地址去掉
    sent.current = true;
    setPhase({ k: "working" });
    history.replaceState(null, "", `${location.pathname}${cleanSearch(location.search)}${location.hash}`);
    try {
      const st = await api<BgmStatus>(PATH_BGM_OAUTH_CALLBACK, { method: "POST", body: JSON.stringify({ code: cb.code, state: cb.state }) });
      setPhase({ k: "done", user: st.user ?? "" });
    } catch (e) {
      const err = e instanceof ApiError ? e : null;
      setPhase({ k: "fail", fail: failOf(err?.status ?? 0, err?.code, e instanceof Error ? e.message : String(e)) });
    }
  };

  useEffect(() => {
    if (phase.k === "working" && !sent.current) void finish();
    if (phase.k !== "app" || "error" in cb) return;
    // 跳 App; 跳走时页面转后台, 回来也不再自动交 (App 已经用掉 state)
    let left = false;
    const hide = () => {
      if (document.visibilityState === "hidden") left = true;
    };
    document.addEventListener("visibilitychange", hide);
    location.href = appLinkOf(cb);
    const t = window.setTimeout(() => !left && setPhase({ k: "choose" }), APP_WAIT_MS);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [phase.k]);

  return (
    <div className="flex h-full w-full items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <KitPage title="连接 Bangumi">
          {phase.k === "app" && <KitLoading inline label="正在打开 AIOA App" />}
          {phase.k === "working" && <KitLoading inline label="正在完成连接" />}
          {phase.k === "choose" && (
            <KitQuiet
              icon={<Smartphone />}
              hint="装了 AIOA App 就在 App 里完成; 没装或打不开, 也可以直接在浏览器里完成。"
              action={
                <KitActions>
                  <Button size="sm" variant="outline" onClick={() => !("error" in cb) && (location.href = appLinkOf(cb))}>
                    <ExternalLink />
                    在 App 里完成
                  </Button>
                  <Button size="sm" onClick={() => void finish()}>
                    在浏览器里完成
                  </Button>
                </KitActions>
              }
            >
              没有跳回 App
            </KitQuiet>
          )}
          {phase.k === "done" && (
            <KitQuiet tone="success" icon={<CircleCheck />} hint="以后打开番剧记录就能看到你在看的番。" action={<Button size="sm" onClick={backToPlugin}>回到番剧记录</Button>}>
              {phase.user ? `已连接 Bangumi 账号 ${phase.user}` : "已连接 Bangumi"}
            </KitQuiet>
          )}
          {phase.k === "fail" && (
            <KitError title={phase.fail.title}>
              {phase.fail.reason}
              <Button size="sm" variant="outline" className="mx-auto mt-3 flex" onClick={backToPlugin}>
                回番剧记录重新授权
              </Button>
            </KitError>
          )}
        </KitPage>
      </div>
    </div>
  );
}
