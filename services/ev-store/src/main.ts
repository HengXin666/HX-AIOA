import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { evServer } from "./http";
import { EvService } from "./service";
import { fileSql } from "./sql";

const TOKEN_MIN = 32;
const token = process.env.EV_STORE_TOKEN ?? "";
if (token.length < TOKEN_MIN) throw new Error(`EV_STORE_TOKEN 至少 ${TOKEN_MIN} 个字符`);
const dir = process.env.EV_STORE_DIR ?? "data";
const port = Number(process.env.EV_STORE_PORT ?? 8787);
mkdirSync(dir, { recursive: true });
// 每个 Hub 实例一个库文件; 主 Hub 的实例名为空
const file = (hub: string) => join(dir, `${(hub || "main").replace(/[^A-Za-z0-9_-]/g, "_")}.db`);
const svc = new EvService((hub) => fileSql(file(hub)));
evServer(svc, token).listen(port, process.env.EV_STORE_HOST ?? "0.0.0.0", () => console.log(`ev-store 监听 ${port}, 库目录 ${dir}`));
