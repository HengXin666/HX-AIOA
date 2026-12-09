import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Dropzone, type DropzoneHandle } from "@hx/ui/ui/dropzone";
import { ImageCropper, type ImageCropperHandle } from "@hx/ui/ui/image-cropper";
import { Camera } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { kitToast } from "../kit/feedback";
import { uploadAvatar } from "../../core/account";

const IMAGES = "image/png,image/jpeg,image/webp,image/gif";
const OUT_PX = 256;
const OUT_QUALITY = 0.9;

// 点头像换图 (对照安卓 AvatarCropper): 选图, 圆形裁剪, 上传得到头像 id 交给 onSaved; 上传中不能再点
// hint: 还没有头像时一直露出相机, 不等悬停
export function AvatarEdit({ label, desc, hint, onSaved, children }: { label: string; desc: string; hint?: boolean; onSaved: (id: string) => Promise<unknown>; children: ReactNode }) {
  const pick = useRef<DropzoneHandle>(null);
  const cropper = useRef<ImageCropperHandle>(null);
  const [src, setSrc] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const blob = await cropper.current?.getBlob({ size: OUT_PX, type: "image/jpeg", quality: OUT_QUALITY });
      if (!blob) throw new Error("裁剪失败, 换一张图试试");
      await onSaved(await uploadAvatar(new File([blob], "avatar.jpg", { type: blob.type })));
      setSrc(null);
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="ghost" className="group/avatar relative size-auto rounded-full p-0" aria-label={label} title={label} disabled={busy} onClick={() => pick.current?.open()}>
        {children}
        <span className={`absolute inset-0 flex items-center justify-center rounded-full text-foreground transition-opacity ${hint ? "text-muted-foreground" : "bg-background/60 opacity-0 group-hover/avatar:opacity-100 group-focus-visible/avatar:opacity-100"}`}>
          <Camera />
        </span>
      </Button>
      <Dropzone ref={pick} accept={IMAGES} multiple={false} minSize={1} overlay={false} onFiles={(fs) => fs[0] && setSrc(fs[0])} onReject={() => kitToast.error("只能选图片")} className="hidden" />
      {src && (
        <Dialog open onOpenChange={(o) => !o && !busy && setSrc(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{label}</DialogTitle>
              <DialogDescription>{desc}</DialogDescription>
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
