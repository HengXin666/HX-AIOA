import { Dropzone, type DropzoneHandle } from "@hx/ui/ui/dropzone";
import { File as FileIcon, Image } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import type { RowAction } from "../chat-view";

const IMAGES = "image/*";

/**
 * 会话的附件入口 (同安卓 GroupRoomPage 更多菜单 图片 / 文件): 整个会话可拖入文件, 输入框里可粘贴截图,
 * "+" 菜单的 图片 / 文件 打开选择框。只交出文件, 上传与进度在 core/outbox。
 */
export function useAttach(send: (files: File[]) => void): { extras: RowAction[]; wrap: (children: ReactNode, className: string) => ReactNode } {
  const any = useRef<DropzoneHandle>(null);
  const images = useRef<DropzoneHandle>(null);
  const reject = () => kitToast.error("文件是空的, 没有发送");
  const extras: RowAction[] = [
    { id: "image", label: "图片", icon: <Image />, run: () => images.current?.open() },
    { id: "file", label: "文件", icon: <FileIcon />, run: () => any.current?.open() },
  ];
  const wrap = (children: ReactNode, className: string) => (
    <Dropzone ref={any} onFiles={send} onReject={reject} minSize={1} paste overlayTitle="松开发送到本会话" hint="图片与文件都可以, 也能在输入框里粘贴截图" className={className}>
      {children}
      <Dropzone ref={images} accept={IMAGES} onFiles={send} onReject={reject} minSize={1} overlay={false} className="hidden" />
    </Dropzone>
  );
  return { extras, wrap };
}
