import { kitToast } from "../kit/feedback";
import { saveFace, type FaceTarget } from "../../core/face-save";
import { useKitImagePicker } from "../kit";

// 行菜单里的 "更换头像" (#535): 与 KitAvatarEdit 同一条管线, 选图必经 1:1 圆形裁剪, 再 saveFace; 不另做弹层
export function useChangeFace(): (target: FaceTarget) => void {
  const picker = useKitImagePicker();
  return (target) =>
    void picker
      .pick({ crop: "avatar" })
      .then(async ([img]) => {
        if (!img) return;
        try {
          await saveFace(target, img);
          kitToast.success("头像已更新");
        } finally {
          URL.revokeObjectURL(img.preview);
        }
      })
      .catch((e: unknown) => kitToast.error(`没换成: ${e instanceof Error ? e.message : String(e)}`));
}
