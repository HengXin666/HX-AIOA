import { Button } from "@hx/ui/ui/button";
import { ImageCropper, type ImageCropperHandle } from "@hx/ui/ui/image-cropper";
import { Slider } from "@hx/ui/ui/slider";
import { Switch } from "@hx/ui/ui/switch";
import { POINT_AVATAR_CROP } from "@hx-aioa/protocol";
import { Crop, Film, X, ZoomIn, ZoomOut } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { avatarCropCore, gifFrameCount } from "./avatar-crop";
import { KitOverlay } from "./overlay";
import { allowMultiple, aspectOf, CROP_SPEC, CROP_ZOOM, cropBehavior, cropViewStyle, fitWithin, isPickable, keepsMotion, outputType, type KitCrop, type KitPicked, type KitPickOptions } from "./image-pick-model";

export type { KitCrop, KitPicked, KitPickOptions } from "./image-pick-model";

// 唯一选图入口 (#535, 与安卓 kit KitImagePicker 同名): 选图 → 本地裁剪 (只在内存里) → 压缩, 交出图片; 上传由调用方做。
// 根上挂一次 <KitImagePicker>, 页面用 useKitImagePicker 取; 拖进来或粘贴的图片调 prepare 走同一个压缩。
export type KitImagePickerApi = {
  pick: (o: KitPickOptions) => Promise<KitPicked[]>;
  prepare: (files: File[], o: KitPickOptions) => Promise<KitPicked[]>;
};

const NO_HOST: KitImagePickerApi = {
  pick: () => Promise.reject(new Error("选图没挂好: 根上缺 <KitImagePicker>")),
  prepare: () => Promise.reject(new Error("选图没挂好: 根上缺 <KitImagePicker>")),
};
const Ctx = createContext<KitImagePickerApi>(NO_HOST);
export const useKitImagePicker = (): KitImagePickerApi => useContext(Ctx);

const TITLE: Record<KitCrop, string> = { avatar: "裁剪头像", screen: "裁剪壁纸", optional: "裁剪图片", none: "裁剪图片" };
const HINT: Record<KitCrop, string> = {
  avatar: "拖动图片挪位置, 滑块或滚轮缩放, 圆圈里的就是头像。",
  screen: "拖动图片挪位置, 滑块或滚轮缩放, 框里的部分铺满屏幕。",
  optional: "拖动边角选范围。",
  none: "拖动边角选范围。",
};

// 裁过的图是 PNG, 按原图类型 (from) 决定输出格式
async function encode(src: Blob, crop: KitCrop, name: string, from = src.type): Promise<KitPicked> {
  const type = outputType(crop, from);
  if (!type) return picked(src, src.type, name, ...(await sizeOf(src)));
  const bmp = await createImageBitmap(src).catch(() => null);
  if (!bmp) return picked(src, src.type, name, 0, 0);
  const { width, height } = fitWithin(bmp.width, bmp.height, CROP_SPEC[crop].edge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, CROP_SPEC[crop].quality));
  return picked(blob ?? src, (blob ?? src).type, name, width, height);
}

async function sizeOf(b: Blob): Promise<[number, number]> {
  const bmp = await createImageBitmap(b).catch(() => null);
  if (!bmp) return [0, 0];
  const r: [number, number] = [bmp.width, bmp.height];
  bmp.close();
  return r;
}

const picked = (blob: Blob, mime: string, name: string, width: number, height: number): KitPicked => ({ blob, mime, width, height, name, preview: URL.createObjectURL(blob) });

const renamed = (name: string, mime: string) => {
  const ext = mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : "jpg";
  return `${name.replace(/\.[^.]+$/, "") || "image"}.${ext}`;
};

type CropAsk = { src: Blob; crop: KitCrop; aspect: number | "free"; done: (b: Blob | null) => void };
type Review = { items: KitPicked[]; done: (items: KitPicked[]) => void };

export function KitImagePicker({ children }: { children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const waiting = useRef<((files: File[]) => void) | null>(null);
  const [multi, setMulti] = useState(false);
  const [ask, setAsk] = useState<CropAsk | null>(null);
  const [review, setReview] = useState<Review | null>(null);

  const cropOne = (src: Blob, crop: KitCrop, aspect: number | "free") => new Promise<Blob | null>((done) => setAsk({ src, crop, aspect, done }));

  const prepareWith = async (files: File[], o: KitPickOptions, reviewing: boolean): Promise<KitPicked[]> => {
    const list = files.filter(isPickable).slice(0, allowMultiple(o) ? undefined : 1);
    if (!list.length) return [];
    const spec = CROP_SPEC[o.crop];
    if (spec.crop === "must") {
      const blob = await cropOne(list[0]!, o.crop, aspectOf(o.crop, { width: window.innerWidth, height: window.innerHeight }));
      if (!blob) return [];
      // 动图头像 (#2129) 已在裁剪弹窗里裁成定长方形 GIF, 不再过画布
      const out = blob.type === "image/gif" ? picked(blob, blob.type, list[0]!.name, ...(await sizeOf(blob))) : await encode(blob, o.crop, list[0]!.name, list[0]!.type);
      return [{ ...out, name: renamed(list[0]!.name, out.mime) }];
    }
    const out = await Promise.all(
      list.map(async (f) => {
        const x = await encode(f, o.crop, f.name);
        return { ...x, name: renamed(f.name, x.mime) };
      }),
    );
    if (!reviewing || spec.crop !== "offer") return out;
    return new Promise<KitPicked[]>((done) => setReview({ items: out, done }));
  };

  const api = useMemo<KitImagePickerApi>(
    () => ({
      prepare: (files, o) => prepareWith(files, o, false),
      pick: (o) =>
        new Promise<File[]>((done) => {
          waiting.current?.([]);
          waiting.current = done;
          setMulti(allowMultiple(o));
          queueMicrotask(() => input.current?.click());
        }).then((files) => prepareWith(files, o, true)),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const settle = (files: File[]) => {
    waiting.current?.(files);
    waiting.current = null;
    if (input.current) input.current.value = "";
  };
  // 关掉系统选图框没选: 浏览器发 cancel, React 还没有这个属性
  useEffect(() => {
    const el = input.current;
    const off = () => settle([]);
    el?.addEventListener("cancel", off);
    return () => el?.removeEventListener("cancel", off);
  }, []);

  return (
    <Ctx.Provider value={api}>
      {children}
      <input ref={input} type="file" accept="image/*" multiple={multi} hidden onChange={(e) => settle([...(e.target.files ?? [])])} />
      {ask && <CropDialog ask={ask} close={() => setAsk(null)} />}
      {review && <ReviewDialog review={review} cropOne={cropOne} close={() => setReview(null)} />}
    </Ctx.Provider>
  );
}

function CropDialog({ ask, close }: { ask: CropAsk; close: () => void }) {
  const cropper = useRef<ImageCropperHandle>(null);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<number>(CROP_ZOOM.min);
  const [frames, setFrames] = useState(0);
  const [motion, setMotion] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const spec = CROP_SPEC[ask.crop];
  const animated = keepsMotion(ask.crop, ask.src.type, frames);
  useEffect(() => {
    let live = true;
    void gifFrameCount(ask.src).then((n) => live && setFrames(n), () => {});
    return () => {
      live = false;
    };
  }, [ask.src]);
  const how = cropBehavior(ask.aspect);
  const view = cropViewStyle(ask.aspect);
  const finish = (b: Blob | null) => {
    ask.done(b);
    close();
  };
  const ok = async () => {
    setBusy(true);
    setError(null);
    const size = spec.aspect === 1 ? spec.edge : undefined;
    const area = cropper.current?.getArea();
    try {
      const gif = area ? await avatarCropCore(ask.src, area, spec.edge, animated && motion) : null;
      const blob = gif ?? (await cropper.current?.getBlob({ size, type: "image/png", round: false }).catch(() => null));
      finish(blob ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitOverlay open onClose={() => !busy && finish(null)} title={TITLE[ask.crop]} description={HINT[ask.crop]} action={{ label: busy ? "处理中…" : "确定", disabled: busy, onClick: () => void ok() }} testId="image-cropper">
      <ImageCropper
        ref={cropper}
        src={ask.src}
        aspect={ask.aspect}
        cropShape={spec.round ? "round" : "rect"}
        dragMode={how.dragMode}
        resizable={how.resizable}
        zoom={zoom}
        onZoomChange={setZoom}
        minZoom={CROP_ZOOM.min}
        maxZoom={CROP_ZOOM.max}
        className={view ? "mx-auto" : "h-72"}
        style={view ?? undefined}
      />
      {animated && (
        <div className="flex items-center gap-3 rounded-lg border border-sem-border px-3 py-2" data-point={POINT_AVATAR_CROP} data-testid="gif-motion">
          <Film className="size-4 shrink-0 text-sem-text-muted" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-sm">保留动画</div>
            <div className="text-xs text-sem-text-muted">{motion ? `动图 ${frames} 帧, 裁好仍会动; 太大时自动缩小或隔帧` : "只取第一帧, 存成静态头像"}</div>
          </div>
          <Switch aria-label="保留动画" checked={motion} onCheckedChange={setMotion} disabled={busy} />
        </div>
      )}
      {error && <div className="text-sm text-sem-danger" role="alert">{error}</div>}
      {how.zoomSlider && (
        <div className="flex items-center gap-3 text-sem-text-muted">
          <ZoomOut className="size-4 shrink-0" aria-hidden />
          <Slider aria-label="缩放" min={CROP_ZOOM.min} max={CROP_ZOOM.max} step={CROP_ZOOM.step} value={[zoom]} formatValue={(v) => `${Math.round(v * 100)}%`} onValueChange={([v]) => v != null && setZoom(v)} disabled={busy} />
          <ZoomIn className="size-4 shrink-0" aria-hidden />
        </div>
      )}
    </KitOverlay>
  );
}

// 消息图片选好后的预览: 默认原样发, 每张可点 "裁剪" 或去掉
function ReviewDialog({ review, cropOne, close }: { review: Review; cropOne: (b: Blob, c: KitCrop, a: number | "free") => Promise<Blob | null>; close: () => void }) {
  const [items, setItems] = useState(review.items);
  const finish = (out: KitPicked[]) => {
    for (const it of items) if (!out.includes(it)) URL.revokeObjectURL(it.preview);
    review.done(out);
    close();
  };
  const recrop = async (i: number) => {
    const cur = items[i]!;
    const blob = await cropOne(cur.blob, "optional", "free");
    if (!blob) return;
    const next = { ...(await encode(blob, "optional", cur.name, cur.mime)), name: cur.name };
    URL.revokeObjectURL(cur.preview);
    setItems((xs) => xs.map((x, j) => (j === i ? next : x)));
  };
  const drop = (i: number) => {
    URL.revokeObjectURL(items[i]!.preview);
    setItems((xs) => xs.filter((_, j) => j !== i));
  };
  return (
    <KitOverlay open onClose={() => finish([])} title={`发送 ${items.length} 张图片`} description={'默认原样发送, 需要时点 "裁剪"。'} action={{ label: "发送", disabled: !items.length, onClick: () => finish(items) }} testId="image-review">
      <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto">
        {items.map((it, i) => (
          <div key={it.preview} className="group relative overflow-hidden rounded-lg border border-sem-border">
            <img src={it.preview} alt={it.name} className="aspect-square w-full object-cover" />
            <div className="absolute inset-x-1 bottom-1 flex justify-between">
              <Button size="icon-sm" variant="secondary" aria-label="裁剪" title="裁剪" onClick={() => void recrop(i)}>
                <Crop />
              </Button>
              <Button size="icon-sm" variant="secondary" aria-label="去掉" title="去掉" onClick={() => drop(i)}>
                <X />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </KitOverlay>
  );
}
