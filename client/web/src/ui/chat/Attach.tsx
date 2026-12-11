import { Dropzone, type DropzoneHandle } from "@hx/ui/ui/dropzone";
import { File as FileIcon, Image } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import type { RowAction } from "../chat-view";
import { useKitImagePicker, type KitPicked } from "../kit";

const asFile = (p: KitPicked) => {
  URL.revokeObjectURL(p.preview);
  return new File([p.blob], p.name, { type: p.mime });
};

/**
 * 会话的附件入口 (同安卓 GroupRoomPage 更多菜单 图片 / 文件): 整个会话可拖入文件, 输入框里可粘贴截图, "+" 菜单的 文件 打开选择框;
 * 图片一律经 KitImagePicker (#535): "+" 菜单的 图片 走 optional (可多选, 预览里可裁), 拖进来与粘贴的图片调 prepare 走同一个压缩。只交出文件, 上传与进度在 core/outbox。
 */
export function useAttach(send: (files: File[]) => void): { extras: RowAction[]; wrap: (children: ReactNode, className: string) => ReactNode } {
  const any = useRef<DropzoneHandle>(null);
  const picker = useKitImagePicker();
  const fail = (e: unknown) => kitToast.error(`没发出去: ${e instanceof Error ? e.message : String(e)}`);
  const reject = () => kitToast.error("文件是空的, 没有发送");
  const drop = (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    const rest = files.filter((f) => !images.includes(f));
    if (rest.length) send(rest);
    if (images.length) void picker.prepare(images, { crop: "none", multiple: true }).then((ps) => ps.length && send(ps.map(asFile)), fail);
  };
  const extras: RowAction[] = [
    { id: "image", label: "图片", icon: <Image />, run: () => void picker.pick({ crop: "optional", multiple: true }).then((ps) => ps.length && send(ps.map(asFile)), fail) },
    { id: "file", label: "文件", icon: <FileIcon />, run: () => any.current?.open() },
  ];
  const wrap = (children: ReactNode, className: string) => (
    <Dropzone ref={any} onFiles={drop} onReject={reject} minSize={1} paste overlayTitle="松开发送到本会话" hint="图片与文件都可以, 也能在输入框里粘贴截图" className={className}>
      {children}
    </Dropzone>
  );
  return { extras, wrap };
}
