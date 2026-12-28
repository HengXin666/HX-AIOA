import { Spin } from "@hx/ui/ui/spin";
import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { kitToast } from "./feedback";
import { KitAvatar, KIT_AVATAR_PX, useFaceSrc, type Face, type KitAvatarSize } from "./avatar";
import { faceAction, LONG_PRESS_MS, type FaceGesture, type KitPicked } from "./image-pick-model";
import { useKitImagePicker } from "./image-picker";
import { KitImageViewer } from "./image-viewer";

// 头像的唯一入口 (#535, 与安卓 kit KitAvatarEdit 同名, 手势表见 image-pick-model faceAction):
// 点 = 看大图 (能改时底部 "更换"), 能改时没图点 = 直接更换, 长按 (按住 500ms) = 直接更换; 更换必经 KitImagePicker 1:1 圆形裁剪。
// 动图头像在这里一直动 (#2129, 资料卡, 设置, 群资料都经它), 列表里的 KitAvatar 只画首帧加 GIF 标。
// 选好先换上本地预览并转圈 (乐观显示), onSave 失败退回原图并 toast "没换成: <原因>"; 不给 onSave 就是只读。头像本身仍由 KitAvatar 画。
type Props = {
  face: Face;
  /** 名字: 图片 alt 与看大图的标题 */
  name: string;
  /** 对象说法, 如 "群头像" "工作区头像" */
  label: string;
  size?: KitAvatarSize;
  /** 大图地址; 不给就用头像本身那张 */
  src?: string | null;
  onSave?: (img: KitPicked) => Promise<void>;
  /** 有图时也画可换角标 (管理弹层等入口, 同安卓 KitAvatarEdit badge); 默认只在没图时画 */
  badge?: boolean;
  className?: string;
};

type Optimistic = { img: KitPicked; saving: boolean; base: string | null };

export function KitAvatarEdit({ face, name, label, size = "default", src, onSave, badge = false, className = "" }: Props) {
  const picker = useKitImagePicker();
  const own = useFaceSrc(face);
  const big = src ?? own;
  const [viewing, setViewing] = useState(false);
  const [opt, setOpt] = useState<Optimistic | null>(null);
  const timer = useRef<number | null>(null);
  const pressed = useRef(false);
  const editable = Boolean(onSave);
  const shown = opt?.img.preview ?? big;
  const px = typeof size === "number" ? size : KIT_AVATAR_PX[size];

  // 新图存好后, 等对象资料里的头像换掉再撤预览, 免得闪回旧图
  useEffect(() => {
    if (opt && !opt.saving && big !== opt.base) {
      URL.revokeObjectURL(opt.img.preview);
      setOpt(null);
    }
  }, [big, opt]);

  const change = async () => {
    if (!onSave || opt?.saving) return;
    setViewing(false);
    const [img] = await picker.pick({ crop: "avatar" }).catch((e: Error) => (kitToast.error(`没换成: ${e.message}`), []));
    if (!img) return;
    setOpt({ img, saving: true, base: big });
    try {
      await onSave(img);
      setOpt((o) => (o ? { ...o, saving: false } : o));
    } catch (e) {
      URL.revokeObjectURL(img.preview);
      setOpt(null);
      kitToast.error(`没换成: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const act = (g: FaceGesture) => {
    const a = faceAction(g, editable, Boolean(shown));
    if (a === "view") setViewing(true);
    else if (a === "change") void change();
  };
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const down = () => {
    pressed.current = false;
    clear();
    timer.current = window.setTimeout(() => {
      pressed.current = true;
      timer.current = null;
      act("press");
    }, LONG_PRESS_MS);
  };
  const click = () => {
    clear();
    if (pressed.current) pressed.current = false;
    else act("tap");
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      act("tap");
    }
  };
  const inert = !editable && !shown;
  return (
    <>
      <span
        role={inert ? undefined : "button"}
        tabIndex={inert ? undefined : 0}
        aria-label={editable ? (shown ? `${label}: 点开看大图, 长按更换` : `设置${label}`) : inert ? undefined : `看${label}`}
        title={editable ? (shown ? "点开看大图, 长按更换" : `设置${label}`) : undefined}
        data-kit="avatar-edit"
        data-editable={editable || undefined}
        className={`group/avatar relative inline-block shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sem-accent ${inert ? "" : "cursor-pointer"} ${className}`}
        style={{ width: px, height: px }}
        onPointerDown={inert ? undefined : down}
        onPointerUp={clear}
        onPointerLeave={clear}
        onPointerCancel={clear}
        onContextMenu={editable ? (e) => e.preventDefault() : undefined}
        onClick={inert ? undefined : click}
        onKeyDown={inert ? undefined : key}
      >
        {opt ? <img src={opt.img.preview} alt={name} draggable={false} className="size-full rounded-full object-cover" /> : <KitAvatar face={face} name={name} size={px} play />}
        {opt?.saving && (
          <span className="absolute inset-0 grid place-items-center rounded-full bg-sem-background/50" aria-label="上传中">
            <Spin />
          </span>
        )}
        {editable && !opt && (badge || !shown) && (
          <span aria-hidden className="absolute right-0 bottom-0 grid size-1/3 min-h-3.5 min-w-3.5 place-items-center rounded-full bg-sem-accent text-sem-on-accent ring-2 ring-sem-background [&_svg]:size-2/3">
            <ImagePlus />
          </span>
        )}
      </span>
      {viewing && (
        <KitImageViewer
          round
          open
          images={[{ src: shown, alt: name }]}
          onClose={() => setViewing(false)}
          actions={editable ? [{ label: "更换", icon: <ImagePlus />, onSelect: () => void change() }] : []}
        />
      )}
    </>
  );
}
