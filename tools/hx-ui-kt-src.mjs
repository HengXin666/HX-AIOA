// HX-UI-KT (#1107) 已独立成仓 HengXin666/HX-UI-KT, AIOA 安卓钉 client/android/gradle/libs.versions.toml 的 hxUiKt 版本。
// 要读库源码的工具 (gen-theme 核对库里的生成物, check-kit 核对件与图标) 从这里取那个版本的源码目录 (相对仓库根):
// - 设了 HX_UI_KT_DIR (联调用的本地 HX-UI-KT 检出, 同 settings.gradle.kts 的 -PhxUiKt) 就用它
// - 否则下载 Pages 上该版本的 sources jar, 解到 client/android/build/hx-ui-kt/<版本>/ (已有就不再下)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = "com/hengxin/hxui";
export const HX_UI_KT_REPO = "https://hengxin666.github.io/HX-UI-KT/maven";

export function hxUiKtVersion() {
  const toml = readFileSync(join(ROOT, "client/android/gradle/libs.versions.toml"), "utf8");
  const v = /^hxUiKt\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  if (!v) throw new Error("client/android/gradle/libs.versions.toml 没有 hxUiKt 版本");
  return v;
}

/** 库 commonMain 里 com/hengxin/hxui 的目录, 相对仓库根。 */
export function hxUiKtSrc() {
  const local = process.env.HX_UI_KT_DIR;
  if (local) return relative(ROOT, resolve(local, "hx-ui-kt/src/commonMain/kotlin", PKG));
  const v = hxUiKtVersion();
  const dir = join(ROOT, "client/android/build/hx-ui-kt", v);
  if (!existsSync(join(dir, "commonMain", PKG))) {
    const jar = `${HX_UI_KT_REPO}/io/github/hengxin666/hx-ui-kt-desktop/${v}/hx-ui-kt-desktop-${v}-sources.jar`;
    const tmp = `${dir}.tmp`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    execFileSync("curl", ["-fsSL", "-o", join(tmp, "src.jar"), jar], { stdio: "inherit" });
    execFileSync("unzip", ["-q", join(tmp, "src.jar"), "-d", tmp], { stdio: "inherit" });
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }
  return relative(ROOT, join(dir, "commonMain", PKG));
}

/** 某一版 HX-UI 发布包里的 tokens.json 与 components.json (HX-UI-KT 比 Web 落后时核对库用), 解到 client/android/build/hx-ui/<版本>/。 */
export function hxUiDist(v) {
  const dir = join(ROOT, "client/android/build/hx-ui", v);
  if (!existsSync(join(dir, "package/dist/tokens.json"))) {
    const tmp = `${dir}.tmp`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    execFileSync("curl", ["-fsSL", "-o", join(tmp, "hx-ui.tgz"), `https://github.com/HengXin666/HX-UI/releases/download/v${v}/hx-ui-${v}.tgz`], { stdio: "inherit" });
    execFileSync("tar", ["-xzf", join(tmp, "hx-ui.tgz"), "-C", tmp, "package/dist/tokens.json", "package/dist/components.json"], { stdio: "inherit" });
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }
  const json = (f) => JSON.parse(readFileSync(join(dir, "package/dist", f), "utf8"));
  return { tokens: json("tokens.json"), components: json("components.json") };
}
