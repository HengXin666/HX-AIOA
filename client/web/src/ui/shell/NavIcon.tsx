import { ICON_MONO_PREFIX } from "@hx-aioa/protocol";
import type { LucideIcon } from "lucide-react";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useAvatar } from "../../core/avatars";
import { isUpload } from "../../core/home-tabs";

// 一个导航图标: 没自选用默认组件; 自选组件库图标按名字懒加载 (只下载用到的那个); 上传的图片 svg: 单色跟主题, img: 原色
export function NavIcon({
  icon,
  fallback: Fallback,
  className = "size-4",
}: {
  icon?: string;
  fallback: LucideIcon;
  className?: string;
}) {
  if (!icon) return <Fallback className={className} />;
  if (isUpload(icon)) return <Upload icon={icon} className={className} />;
  return (
    <DynamicIcon
      name={icon as IconName}
      className={className}
      fallback={() => <Fallback className={className} />}
    />
  );
}

function Upload({ icon, className }: { icon: string; className: string }) {
  const url = useAvatar(icon.slice(icon.indexOf(":") + 1));
  if (!url)
    return <span className={`${className} shrink-0 rounded-[4px] bg-muted`} />;
  if (icon.startsWith(ICON_MONO_PREFIX))
    return (
      <span
        aria-hidden
        className={`${className} shrink-0 bg-current`}
        style={{
          mask: `url(${url}) center / contain no-repeat`,
          WebkitMask: `url(${url}) center / contain no-repeat`,
        }}
      />
    );
  return (
    <img
      src={url}
      alt=""
      className={`${className} shrink-0 rounded-[4px] object-cover`}
    />
  );
}
