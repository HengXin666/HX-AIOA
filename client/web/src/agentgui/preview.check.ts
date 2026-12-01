// 预览地址自测: node --import tsx client/web/src/agentgui/preview.check.ts (不进应用包)
import { localTarget, previewBlock, previewUrl } from "./preview";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
ok(previewUrl("http://10.0.0.2:7788/", "/pv/t/", "/a/b?x=1") === "http://10.0.0.2:7788/pv/t/a/b?x=1", "拼地址: 去掉多余斜杠");
ok(previewUrl("https://h.example", "/pv/t/", "") === "https://h.example/pv/t/", "空路径 = 根");
ok(previewBlock(null, "https:") !== "", "没连上不能预览");
ok(previewBlock({ kind: "lan", url: "http://192.168.1.5:7788" }, "https:").includes("新标签"), "https 页嵌局域网 http 被挡");
ok(previewBlock({ kind: "local", url: "http://127.0.0.1:7788" }, "https:") === "", "本机回环可以嵌");
ok(previewBlock({ kind: "tunnel", url: "https://x.example" }, "https:") === "", "https 穿透可以嵌");
ok(previewBlock({ kind: "lan", url: "http://192.168.1.5:7788" }, "http:") === "", "http 页面可以嵌 http");
ok(JSON.stringify(localTarget("http://localhost:5173/a?b=1")) === JSON.stringify({ port: 5173, path: "/a?b=1" }), "终端链接: localhost 带端口与路径");
ok(localTarget("http://127.0.0.1:3000")?.path === "/" && localTarget("http://0.0.0.0:8080/")?.port === 8080, "127.0.0.1 / 0.0.0.0");
ok(localTarget("http://localhost/")?.port === 80, "没写端口按协议");
ok(localTarget("https://github.com/x") === null && localTarget("http://192.168.1.2:5173") === null, "外部地址不拦");
console.log(`预览自测 ${n} 项通过`);
