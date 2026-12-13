// 切点 ui.feed.open 的 core: 实现 (#666): 条目详情里点链接或图片; 入参: 条目 id, 链接还是图片, 地址, 文字;
// 结果: true = 已处理 (链接在新标签页打开), false = 交回 Kit 件 (图片由 KitMedia 用 KitImageViewer 看大图, image.md)。插件可改链接去向或接管图片
export type FeedOpen = { key: string; kind: "link" | "image"; url: string; label?: string };

export function feedOpen(t: FeedOpen): boolean {
  if (t.kind === "image") return false;
  window.open(t.url, "_blank", "noopener,noreferrer");
  return true;
}
