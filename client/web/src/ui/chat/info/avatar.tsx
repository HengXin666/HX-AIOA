import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Dropzone, type DropzoneHandle } from "@hx/ui/ui/dropzone";
import { ImageCropper, type ImageCropperHandle } from "@hx/ui/ui/image-cropper";
import { Camera } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { kitToast } from "../../kit/feedback";
import { uploadAvatar } from "../../../core/account";
import { chats } from "../../../core/chats";

const IMAGES = "image/png,image/jpeg,image/webp,image/gif";
const OUT_PX = 256;
const OUT_QUALITY = 0.9;

// 更换群头像 (#416, 对照安卓 GroupHead "点头像更换" + AvatarCropper): 选图, 圆形裁剪, 上传后改群资料; 上传中不能再点
export function GroupAvatar({ channel, edit, children }: { channel: string; edit: boolean; children: ReactNode }) {
  const pick = useRef<DropzoneHandle>(null);
  const cropper = useRef<ImageCropperHandle>(null);
  const [src, setSrc] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  if (!edit) return <>{children}</>;
  const save = async () => {
    setBusy(true);
    try {
      const blob = await cropper.current?.getBlob({ size: OUT_PX, type: "image/jpeg", quality: OUT_QUALITY });
      if (!blob) throw new Error("裁剪失败, 换一张图试试");
      const id = await uploadAvatar(new File([blob], "group.jpg", { type: blob.type }));
      await chats.patch(channel, { avatar: id });
      kitToast.success("群头像已更新");
      setSrc(null);
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="ghost" className="group/avatar relative size-auto rounded-full p-0" aria-label="更换群头像" title="更换群头像" disabled={busy} onClick={() => pick.current?.open()}>
        {children}
        <span className="absolute inset-0 flex items-center justify-center rounded-full bg-background/60 text-foreground opacity-0 transition-opacity group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100">
          <Camera />
        </span>
      </Button>
      <Dropzone ref={pick} accept={IMAGES} multiple={false} minSize={1} overlay={false} onFiles={(fs) => fs[0] && setSrc(fs[0])} onReject={() => kitToast.error("只能选图片")} className="hidden" />
      {src && (
        <Dialog open onOpenChange={(o) => !o && !busy && setSrc(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>更换群头像</DialogTitle>
              <DialogDescription>拖动与缩放选好范围, 所有成员都会看到新头像。</DialogDescription>
            </DialogHeader>
            <ImageCropper ref={cropper} src={src} aspect={1} cropShape="round" className="h-72" />
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={() => setSrc(null)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => void save()}>
                {busy ? "上传中…" : "保存"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
