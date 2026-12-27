// 选图管线规格与头像手势自测 (#535): node --import tsx client/web/src/ui/kit/image-pick-model.check.ts (不进应用包)
import { clampOffset, cropArea } from "@hx/ui/ui/image-cropper-model";
import { allowMultiple, aspectOf, CROP_SPEC, CROP_ZOOM, cropBehavior, cropViewStyle, faceAction, fitWithin, keepsMotion, outputType } from "./image-pick-model";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

eq(CROP_SPEC.avatar.crop, "must", "头像必裁");
eq(CROP_SPEC.avatar.round && CROP_SPEC.avatar.aspect === 1, true, "头像 1:1 圆形取景");
eq(CROP_SPEC.screen.crop, "must", "壁纸必裁");
eq(CROP_SPEC.optional.crop, "offer", "消息图默认不裁, 预览里可裁");
eq(aspectOf("screen", { width: 1080, height: 2400 }), 0.45, "壁纸按屏幕宽高比");
eq(allowMultiple({ crop: "avatar", multiple: true }), false, "头像不许多选");
eq(allowMultiple({ crop: "optional", multiple: true }), true, "消息图可多选");
eq(fitWithin(4000, 3000, 2048), { width: 2048, height: 1536 }, "长边压到 2048");
eq(fitWithin(800, 600, 2048), { width: 800, height: 600 }, "小图不放大");
eq(outputType("optional", "image/gif"), null, "消息 GIF 原样");
eq(outputType("avatar", "image/gif"), "image/webp", "GIF 当头像裁成静态 WebP");
eq(outputType("avatar", "image/jpeg"), "image/jpeg", "照片头像 JPEG");
eq(outputType("optional", "image/png"), "image/webp", "透明图保留透明");
eq(faceAction("tap", true, true), "view", "能改有图: 点看大图");
eq(faceAction("tap", true, false), "change", "能改没图: 点直接更换");
eq(faceAction("press", true, true), "change", "能改: 长按直接更换");
eq(faceAction("tap", false, true), "view", "不能改有图: 点看大图");
eq(faceAction("press", false, true), "view", "不能改: 长按同点");
eq(faceAction("tap", false, false), null, "不能改没图: 不响应");
eq(cropBehavior(1), { dragMode: "image", resizable: false, zoomSlider: true }, "头像: 拖动交给图片, 框不能拉, 有缩放滑块 (#860)");
eq(cropBehavior(aspectOf("screen", { width: 1440, height: 900 })).dragMode, "image", "壁纸固定比例也拖图片");
eq(cropBehavior("free"), { dragMode: "auto", resizable: true, zoomSlider: false }, "消息图自由裁剪不变");
eq(cropViewStyle(1)?.aspectRatio, "1", "头像取景容器是方形");
eq(cropViewStyle("free"), null, "自由裁剪沿用原容器");
// 放大 2 倍后把图片往右下拖 (60, 40) 显示 px: 圆里看到的是原图偏左上的一块, 不是居中 (#860)
const geom = { frame: { width: 240, height: 240 }, image: { width: 1000, height: 1000 } };
const centered = cropArea({ x: 0, y: 0, zoom: 2, rotation: 0 }, geom);
const moved = cropArea({ x: 60, y: 40, zoom: 2, rotation: 0 }, geom);
eq(centered, { x: 250, y: 250, width: 500, height: 500 }, "不拖时裁居中");
eq(moved, { x: 125, y: 167, width: 500, height: 500 }, "拖动后裁剪区域跟着偏移, 宽高不变");
eq(cropArea(clampOffset({ x: 999, y: 0, zoom: CROP_ZOOM.max, rotation: 0 }, geom), geom), { x: 0, y: 375, width: 250, height: 250 }, "拖过头停在原图左边缘, 不出空角");
eq(keepsMotion("avatar", "image/gif", 12), true, "头像选多帧 GIF: 保留动画 (#2129)");
eq(keepsMotion("avatar", "image/gif", 1), false, "单帧 GIF 当静态图");
eq(keepsMotion("avatar", "image/png", 0), false, "非 GIF 不走动图");
eq(keepsMotion("screen", "image/gif", 12), false, "壁纸不做动图");
console.log(`选图管线与头像手势自测通过 (${n} 项)`);
