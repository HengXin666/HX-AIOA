import { ICON_IMG_PREFIX, ICON_MONO_PREFIX } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import type { LucideIcon } from "lucide-react";
import { DynamicIcon, iconNames, type IconName } from "lucide-react/dynamic";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { uploadAvatar } from "../../core/account";
import { setNavIcon } from "../../core/home-tabs";
import { NavIcon } from "./NavIcon";

const COMMON: IconName[] = [
  "gauge",
  "layout-dashboard",
  "message-circle",
  "activity",
  "bot",
  "server",
  "hard-drive",
  "cloud",
  "folder-git-2",
  "code-xml",
  "database",
  "cpu",
  "globe",
  "folder",
  "star",
  "rocket",
  "flame",
  "heart",
  "zap",
  "user",
];
const SHOWN = 60;

// 换导航图标 (#167, 对照安卓 SpaceIconSheet): 组件库图标搜一个, 或上传图片 (原色 / 单色); 存账号设置, 手机同步
export function IconPicker({
  id,
  title,
  current,
  fallback,
  onClose,
  save,
}: {
  id: string;
  title: string;
  current?: string;
  fallback: LucideIcon;
  onClose: () => void;
  /** 存到哪里: 缺省存账号设置 homeTabs.icons; 插件空间存它自己的 state.icon */
  save?: (icon: string | null) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [mono, setMono] = useState(true);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const list = useMemo(
    () =>
      q.trim()
        ? iconNames
            .filter((n) => n.includes(q.trim().toLowerCase()))
            .slice(0, SHOWN)
        : COMMON,
    [q],
  );
  const pick = (icon: string | null) =>
    void (save ?? ((v: string | null) => setNavIcon(id, v)))(icon).then(
      onClose,
    );
  const upload = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      const hash = await uploadAvatar(f);
      pick((mono ? ICON_MONO_PREFIX : ICON_IMG_PREFIX) + hash);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <NavIcon icon={current} fallback={fallback} className="size-5" />
            {title} 的图标
          </DialogTitle>
          <DialogDescription>
            和手机用同一份配置, 改了两边都换。
          </DialogDescription>
        </DialogHeader>
        <Input
          placeholder="搜图标, 如 server, cloud, github"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
        <div className="grid max-h-72 grid-cols-8 gap-1 overflow-y-auto">
          {list.map((n) => (
            <button
              key={n}
              type="button"
              title={n}
              onClick={() => pick(n)}
              className={`grid aspect-square place-items-center rounded-lg hover:bg-muted ${current === n ? "bg-accent ring-1 ring-ring" : ""}`}
            >
              <DynamicIcon name={n} className="size-5" />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-sm">
          <span className="text-muted-foreground">上传图片</span>
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={mono}
              onChange={(e) => setMono(e.target.checked)}
            />
            单色 (跟主题着色, 适合 SVG / 线条图标)
          </label>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            disabled={busy}
            onClick={() => file.current?.click()}
          >
            {busy ? "上传中" : "选择图片"}
          </Button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </div>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => pick(null)}
            disabled={!current}
          >
            恢复默认
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
