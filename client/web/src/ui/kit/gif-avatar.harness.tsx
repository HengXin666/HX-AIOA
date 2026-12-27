import { AVATAR_EDGE, MAX_AVATAR_GIF_BYTES, PATH_AVATARS, gifCrop, gifEncode, type GifFrame, type UserPublic } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { KitAvatar, KitAvatarEdit, KitBlock, useKitImagePicker } from ".";
import { putAvatar } from "../../core/account";
import { mockApi, mockSignIn } from "../dev/harness";

// ?mock=gif-avatar (#2129): 动图头像的真实界面图例; &step=crop 选了一张 GIF 后的裁剪弹窗 (默认), &step=done 存好后列表画首帧加 GIF 标, 资料卡里在动
const W = 320;
const H = 240;
const FRAMES = 24;
const ME = { id: "u_me", name: "Heng_Xin", display: "Heng_Xin", role: "owner", status: "active" } as unknown as UserPublic;

/** 程序画的样图: 渐变天空, 一颗绕圈的球和一条转动的光带, 一眼看得出在动 */
function demoGif(): Uint8Array {
  const frames: GifFrame[] = [];
  for (let f = 0; f < FRAMES; f++) {
    const t = (f / FRAMES) * Math.PI * 2;
    const bx = W / 2 + Math.cos(t) * 70;
    const by = H / 2 + Math.sin(t) * 50;
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        const ball = (x - bx) ** 2 + (y - by) ** 2 < 34 ** 2;
        const band = Math.abs(Math.sin(t) * (x - W / 2) - Math.cos(t) * (y - H / 2)) < 10;
        rgba[o] = ball ? 255 : band ? 250 : 40 + (y * 60) / H;
        rgba[o + 1] = ball ? 196 : band ? 240 : 70 + (x * 80) / W;
        rgba[o + 2] = ball ? 64 : band ? 255 : 150 + (y * 90) / H;
        rgba[o + 3] = 255;
      }
    }
    frames.push({ rgba, delay: 6 });
  }
  return gifEncode(frames, W, H, 0);
}

const store = new Map<string, Blob>();

export default function GifAvatarHarness() {
  const step = new URLSearchParams(location.search).get("step") ?? "crop";
  const picker = useKitImagePicker();
  const [photo, setPhoto] = useState<string | undefined>();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    mockApi(ME, (path, init) => {
      if (path === PATH_AVATARS && init?.method === "PUT") {
        const id = `gif${store.size}`;
        store.set(id, init.body as Blob);
        return { id };
      }
      const blob = store.get(path.slice(path.lastIndexOf("/") + 1));
      return blob ? new Response(blob, { headers: { "content-type": blob.type } }) : undefined;
    });
    void mockSignIn().then(async () => {
      const src = demoGif();
      if (step === "done") {
        const out = gifCrop(src, { x: 60, y: 20, side: 200 }, { edge: AVATAR_EDGE, maxBytes: MAX_AVATAR_GIF_BYTES });
        setPhoto(await putAvatar(new Blob([out as BlobPart], { type: "image/gif" })));
      }
      setReady(true);
      if (step === "crop") {
        const [img] = await picker.prepare([new File([src as BlobPart], "loop.gif", { type: "image/gif" })], { crop: "avatar" });
        if (img) setPhoto(await putAvatar(img.blob));
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!ready) return null;
  const face = { kind: "agent", brand: false, photo } as const;
  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-6">
      <KitBlock title="头像 (设置 → 账号, 群资料, 接入 Agent 同一个件)">
        <div className="flex items-center gap-4">
          <KitAvatarEdit face={face} name="Heng_Xin" label="头像" size="xl" onSave={async (img) => setPhoto(await putAvatar(img.blob))} badge />
          <div className="text-sm text-sem-text-muted">{photo ? "动图头像已换上, 各处一起动" : "点头像选一张 GIF, 圆框里拖动缩放"}</div>
        </div>
      </KitBlock>
      {([
        ["列表, 消息, 成员行: 只画首帧, 标 GIF", false],
        ["资料卡, 换头像入口, 大图: 在动", true],
      ] as const).map(([title, play]) => (
        <KitBlock key={title} title={title}>
          <div className="flex items-end gap-4" data-row={play ? "play" : "still"}>
            {(["xs", "sm", "default", "lg", "xl"] as const).map((s) => (
              <div key={s} className="flex flex-col items-center gap-1 text-xs text-sem-text-muted">
                <KitAvatar face={face} name="Heng_Xin" size={s} play={play} />
                {s}
              </div>
            ))}
          </div>
        </KitBlock>
      ))}
    </div>
  );
}
