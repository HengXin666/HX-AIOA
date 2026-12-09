// 选图管线规格与头像手势自测 (#535): node --import tsx client/web/src/ui/kit/image-pick-model.check.ts (不进应用包)
import { allowMultiple, aspectOf, CROP_SPEC, faceAction, fitWithin, outputType } from "./image-pick-model";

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
console.log(`选图管线与头像手势自测通过 (${n} 项)`);
