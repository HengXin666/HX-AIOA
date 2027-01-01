// 端到端实测的 Web 逐步截图 (#2544): Playwright 以主人身份打开 wrangler dev 一起出的 Web, 每步一张; 仓库不装 Playwright, CI 临时装 playwright-core 用 runner 的 Chrome
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SIZE = { width: 1440, height: 900 };
const SETTLE_MS = 1500;
const NAV_MS = 30_000;
const CHROMES = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

async function playwright() {
  const dir = process.env.PW_MODULE;
  try {
    return dir ? await import(pathToFileURL(join(dir, "index.mjs")).href) : await import("playwright-core");
  } catch (e) {
    throw new Error(`找不到 playwright-core (设 PW_MODULE=<node_modules/playwright-core 目录>): ${e instanceof Error ? e.message : e}`);
  }
}

/** 开浏览器并登录: 刷新令牌写进 localStorage, 页面自己换访问令牌 (同 Web 关页再开)。 */
export async function openShots({ server, refresh, out }) {
  mkdirSync(out, { recursive: true });
  const pw = await playwright();
  const executablePath = process.env.CHROME || CHROMES.find((p) => existsSync(p));
  const browser = await pw.chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox", "--force-device-scale-factor=1"] });
  const page = await browser.newPage({ viewport: SIZE, locale: "zh-CN", timezoneId: "Asia/Shanghai", colorScheme: "light" });
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(m.text()));
  await page.addInitScript((r) => {
    if (!localStorage.getItem("aioa.loop")) localStorage.setItem("aioa.refresh", r), localStorage.setItem("aioa.loop", "1");
  }, refresh);
  const shots = [];
  return {
    shots,
    logs,
    page,
    /** 去 hash 路由, 等 text 出现 (给了的话), 截整屏。 */
    async shot(name, hash, { text, note = "" } = {}) {
      await page.goto(`${server}/${hash}`, { waitUntil: "domcontentloaded", timeout: NAV_MS });
      let seen = !text;
      if (text) seen = await page.getByText(text, { exact: false }).first().waitFor({ timeout: NAV_MS }).then(() => true, () => false);
      await page.waitForTimeout(SETTLE_MS);
      const file = join(out, `${name}.png`);
      await page.screenshot({ path: file });
      shots.push({ name, file, hash, text: text ?? "", seen, note });
      return seen;
    },
    close: () => browser.close(),
  };
}
