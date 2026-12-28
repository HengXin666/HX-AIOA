// 代码托管 PR 的只读形状 (#2273): 切点 vcs.pr.read / vcs.pr.file.read 的结果, 谁接 (如 GitHub 授权插件) 内核不知道
export type VcsFileStatus = "added" | "modified" | "deleted" | "renamed";

export type VcsPrMeta = { title: string; body: string; author: string; head: string; base: string; draft: boolean; url: string };

// patch 是这个文件的 unified diff 块 (不含文件头); 二进制或过大时托管方不给, added / removed 仍是托管方的计数
export type VcsPrFile = { path: string; status: VcsFileStatus; prev?: string; patch?: string; added: number; removed: number };
