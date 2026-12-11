import {
  Copy,
  ExternalLink,
  FolderGit2,
  Link2,
  PanelRightOpen,
  Terminal,
} from "lucide-react";
import { go, href } from "../../app/router";
import { copyText, fullLink, type KitMenuItem } from "./KitMenu";

const GH = "https://github.com";

// 仓库右键 (#167): 总览仓库卡与 GitHub 页共用
export function repoMenu(repo: string): KitMenuItem[] {
  const to = href({ name: "res", tab: "gh", id: repo });
  const url = `${GH}/${repo}`;
  return [
    { title: repo },
    {
      label: "查看仓库",
      icon: PanelRightOpen,
      onSelect: () => go({ name: "res", tab: "gh", id: repo }),
    },
    {
      label: "在新标签页打开",
      icon: ExternalLink,
      onSelect: () => window.open(fullLink(to), "_blank"),
    },
    {
      label: "在 GitHub 打开",
      icon: FolderGit2,
      onSelect: () => window.open(url, "_blank", "noopener"),
    },
    "sep",
    {
      label: "复制仓库名",
      icon: Copy,
      onSelect: () => copyText(repo, "仓库名"),
    },
    {
      label: "复制 GitHub 链接",
      icon: Link2,
      onSelect: () => copyText(url, "链接"),
    },
    {
      label: "复制 clone 命令",
      icon: Terminal,
      onSelect: () => copyText(`git clone ${url}.git`, " clone 命令"),
    },
  ];
}

// 外链行右键: PR, Issue, 分支, 运行, 历史
export function linkMenu(title: string, url: string): KitMenuItem[] {
  return [
    { title },
    {
      label: "在新标签页打开",
      icon: ExternalLink,
      onSelect: () => window.open(url, "_blank", "noopener"),
    },
    "sep",
    { label: "复制标题", icon: Copy, onSelect: () => copyText(title, "标题") },
    { label: "复制链接", icon: Link2, onSelect: () => copyText(url, "链接") },
  ];
}
