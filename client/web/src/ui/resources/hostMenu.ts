import type { HostCard } from "@hx-aioa/protocol";
import { Copy, ExternalLink, Link2, PanelRightOpen, Plus } from "lucide-react";
import { go, href } from "../../app/router";
import { copyText, fullLink, type KitMenuItem } from "../kit/KitMenu";

// 主机右键 (#167): 主机页卡片与总览设备小卡共用
export function hostMenu(h: HostCard, add?: () => void): KitMenuItem[] {
  const to = href({ name: "res", tab: "hosts", id: h.subject });
  const name = h.info.hostname ?? h.subject;
  return [
    { title: name },
    {
      label: "查看详情",
      icon: PanelRightOpen,
      onSelect: () => go({ name: "res", tab: "hosts", id: h.subject }),
    },
    {
      label: "在新标签页打开",
      icon: ExternalLink,
      onSelect: () => window.open(fullLink(to), "_blank"),
    },
    "sep",
    {
      label: "复制主机名",
      icon: Copy,
      onSelect: () => copyText(name, "主机名"),
    },
    {
      label: "复制 IP",
      icon: Copy,
      hidden: !h.info.ip,
      onSelect: () => copyText(h.info.ip ?? "", " IP"),
    },
    {
      label: "复制探针名",
      icon: Copy,
      hidden: name === h.subject,
      onSelect: () => copyText(h.subject, "探针名"),
    },
    {
      label: "复制链接",
      icon: Link2,
      onSelect: () => copyText(fullLink(to), "链接"),
    },
    ...(add
      ? ([
          "sep",
          { label: "添加主机", icon: Plus, onSelect: add },
        ] as KitMenuItem[])
      : []),
  ];
}
