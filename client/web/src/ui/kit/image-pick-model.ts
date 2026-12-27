// 选图管线的规格表 (#535, docs/design/ui-spec/patterns/image.md 第 2 节): 每种用途裁不裁, 取景比例, 输出多大多清楚; 纯数据, 自测 image-pick-model.check.ts
export type KitCrop = "avatar" | "screen" | "optional" | "none";
export type KitPickOptions = { crop: KitCrop; multiple?: boolean };

/** 选好的一张图: 已裁好压好, preview 是 object URL, 用完 revoke。 */
export type KitPicked = { blob: Blob; mime: string; width: number; height: number; preview: string; name: string };

type Spec = {
  /** must: 选完必进裁剪; offer: 预览里可点 "裁剪"; never: 不裁 */
  crop: "must" | "offer" | "never";
  /** 取景比例: 数字, 按屏幕宽高比, 或自由 */
  aspect: number | "screen" | "free";
  round: boolean;
  /** 输出长边上限 (px); avatar 是定长正方形 */
  edge: number;
  quality: number;
};

export const CROP_SPEC: Record<KitCrop, Spec> = {
  avatar: { crop: "must", aspect: 1, round: true, edge: 256, quality: 0.9 },
  screen: { crop: "must", aspect: "screen", round: false, edge: 2160, quality: 0.85 },
  optional: { crop: "offer", aspect: "free", round: false, edge: 2048, quality: 0.85 },
  none: { crop: "never", aspect: "free", round: false, edge: 2048, quality: 0.85 },
};

/** 只有消息图片 (optional / none) 能多选。 */
export const allowMultiple = (o: KitPickOptions): boolean => Boolean(o.multiple) && CROP_SPEC[o.crop].crop !== "must";

/** 等比缩到长边不超过 edge; 本来就小的不放大。 */
export function fitWithin(w: number, h: number, edge: number): { width: number; height: number } {
  const k = Math.min(1, edge / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** 输出格式: 照片 JPEG; 可能带透明的 (PNG / WebP / GIF, 如单色图标与透明 logo) 用 WebP 保留透明; 不裁的 GIF 原样不动 (返回 null)。 */
export function outputType(crop: KitCrop, mime: string): "image/jpeg" | "image/webp" | null {
  if (mime === "image/gif" && CROP_SPEC[crop].crop !== "must") return null;
  return mime === "image/png" || mime === "image/webp" || mime === "image/gif" ? "image/webp" : "image/jpeg";
}

/** 动图头像 (#2129, 切点 ui.avatar.crop): 头像取景里的多帧 GIF 默认裁成仍会动的方形 GIF, 不转静态。 */
export const keepsMotion = (crop: KitCrop, mime: string, frames: number): boolean => crop === "avatar" && mime === "image/gif" && frames > 1;

export const isPickable = (f: { type: string }): boolean => f.type.startsWith("image/");

/** 取景比例换成数字; screen 按当前视口。 */
export const aspectOf = (crop: KitCrop, viewport: { width: number; height: number }): number | "free" => {
  const a = CROP_SPEC[crop].aspect;
  return a === "screen" ? viewport.width / Math.max(1, viewport.height) : a;
};

/** 裁剪弹窗的缩放范围: 1 = 恰好盖满取景框, 与 HX-UI ImageCropper 默认一致。 */
export const CROP_ZOOM = { min: 1, max: 4, step: 0.01 } as const;
/** 取景区最高占视口多少 (vh), 免得方形取景把弹窗顶出屏幕。 */
export const CROP_VIEW_MAX_VH = 55;

export type CropBehavior = { dragMode: "auto" | "image"; resizable: boolean; zoomSlider: boolean };
/** 固定比例 (头像, 壁纸) 的框本来就是定死的, 拖动只能交给图片, 否则放大后只能裁居中那块 (#860); 自由比例保留拖框调范围。 */
export function cropBehavior(aspect: number | "free"): CropBehavior {
  const fixed = aspect !== "free";
  return { dragMode: fixed ? "image" : "auto", resizable: !fixed, zoomSlider: fixed };
}

/** 取景容器的 CSS: 固定比例时容器与取景框同比例, 宽度受视口高度约束; 自由比例沿用原来的矮宽容器 (返回 null)。 */
export function cropViewStyle(aspect: number | "free"): { aspectRatio: string; width: string } | null {
  if (aspect === "free") return null;
  return { aspectRatio: String(aspect), width: `min(100%, calc(${CROP_VIEW_MAX_VH}vh * ${aspect}))` };
}

/** 头像手势表 (image.md 第 1 节): 点 / 长按 x 能不能改 x 有没有图 → 看大图, 直接更换, 或不响应。 */
export type FaceGesture = "tap" | "press";
export type FaceAct = "view" | "change" | null;
export function faceAction(g: FaceGesture, editable: boolean, hasImage: boolean): FaceAct {
  if (editable) return g === "press" || !hasImage ? "change" : "view";
  return hasImage ? "view" : null;
}

/** Web 按住多久算长按 (ms), 与安卓系统长按同量级。 */
export const LONG_PRESS_MS = 500;
