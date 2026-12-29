// 组件库两端截图 (#219): 每个 Kit 件一张 Web 图一张安卓图, 放 docs/api/plugin-ui/{web,android}/<件名>.png, plugin-ui.md 并排引用
// 用法: pnpm run kit:shots [-- --web] [-- --android]; 不给参数两端都截。
// Web: 起 vite dev, 用本机 Chromium 无头打开 ?kitshots=<件名>, ImageMagick 裁掉空白; 安卓: 跑 :ui 桌面截图测试 KitGalleryShotsTest。
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kitBuilt, UI_KIT } from "@hx-aioa/protocol";

const OUT = "docs/api/plugin-ui";
const PORT = 5199;
const WIDTH = 480;
const HEIGHT = 2000;
const PAD = 16;
const BOOT_MS = 60_000;
const BG = "#ffffff";
// 页面还没画完就截到的是一张白图, 裁完只剩边框; 小于这个宽度就重截
const MIN_SHOT_W = 80;
const TRIES = 5;
const BUDGET_MS = 8000;
const ANDROID_OUT = "client/android/ui/build/outputs/roborazzi/kit-gallery";
// 只给宿主外框用的件 (nodes 为空) 插件碰不到, 不截; 还没两端实现的件 (planned / todo) 同画廊 BUILT_KIT, 做齐了再截
export const SHOT_KITS = UI_KIT.filter((k) => k.nodes.length && kitBuilt(k)).map((k) => k.name);

const args = process.argv.slice(2);
const both = !args.includes("--web") && !args.includes("--android");

function run(cmd: string, argv: string[], quiet = false, cwd?: string, env?: NodeJS.ProcessEnv): void {
  const r = spawnSync(cmd, argv, { cwd, env: { ...process.env, ...env }, stdio: quiet ? "ignore" : "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.join(" ")} 失败 (${r.status})`);
}

const shotWidth = (file: string): number => Number(spawnSync("magick", ["identify", "-format", "%w", file]).stdout.toString()) || 0;

function chrome(): string {
  for (const c of [process.env.CHROME, "chromium", "chromium-browser", "google-chrome-stable", "google-chrome"]) {
    if (c && spawnSync("which", [c]).status === 0) return c;
  }
  throw new Error("找不到 Chromium, 设 CHROME=<可执行文件>");
}

async function waitUp(url: string): Promise<void> {
  const end = Date.now() + BOOT_MS;
  while (Date.now() < end) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`vite dev 没起来: ${url}`);
}

async function web(): Promise<void> {
  const bin = chrome();
  const dir = join(OUT, "web");
  mkdirSync(dir, { recursive: true });
  const vite = spawn("pnpm", ["exec", "vite", "--port", String(PORT), "--strictPort"], { cwd: "client/web", stdio: "ignore" });
  try {
    const base = `http://localhost:${PORT}/`;
    await waitUp(base);
    const tmp = join(tmpdir(), "aioa-kit-shot.png");
    for (const name of SHOT_KITS) {
      const out = join(dir, `${name}.png`);
      for (let i = 1; ; i++) {
        rmSync(tmp, { force: true });
        run(bin, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${WIDTH},${HEIGHT}`, `--virtual-time-budget=${BUDGET_MS * i}`, `--screenshot=${tmp}`, `${base}?kitshots=${name}`], true);
        run("magick", [tmp, "-trim", "+repage", "-bordercolor", BG, "-border", String(PAD), out]);
        if (shotWidth(out) >= MIN_SHOT_W) break;
        if (i >= TRIES) throw new Error(`Web 截图 ${name} 一直是白的`);
      }
      console.log(`web/${name}.png`);
    }
  } finally {
    vite.kill();
  }
}

function android(): void {
  const env = { ANDROID_HOME: process.env.ANDROID_HOME ?? "", JAVA_HOME: process.env.JAVA_HOME ?? "" };
  run("./gradlew", [":ui:recordRoborazziDesktop", "--tests", "com.hengxin.aioa.kit.KitGalleryShotsTest", "-PdesktopOnly=true", "--rerun"], false, "client/android", env);
  const dir = join(OUT, "android");
  mkdirSync(dir, { recursive: true });
  for (const name of SHOT_KITS) {
    const src = join(ANDROID_OUT, `${name}.png`);
    if (!existsSync(src)) throw new Error(`安卓截图缺 ${name}`);
    run("magick", [src, "-trim", "+repage", "-bordercolor", BG, "-border", String(PAD), join(dir, `${name}.png`)]);
    console.log(`android/${name}.png`);
  }
}

async function main(): Promise<void> {
  if (both || args.includes("--web")) await web();
  if (both || args.includes("--android")) android();
  // 两端都按当前样例截过才记哈希: gen:ui-docs --check 用它发现漏截 (只截一端不记)
  if (both) writeFileSync(join(OUT, "shots.stamp"), `${createHash("sha256").update(readFileSync(join(OUT, "gallery.json"))).digest("hex")}\n`);
}

void main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
