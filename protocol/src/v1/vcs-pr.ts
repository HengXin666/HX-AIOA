// 代码托管 PR 的只读形状 (#2273): 切点 vcs.pr.read / vcs.pr.file.read 的结果, 谁接 (如 GitHub 授权插件) 内核不知道
export type VcsFileStatus = "added" | "modified" | "deleted" | "renamed";

export type VcsPrMeta = { title: string; body: string; author: string; head: string; base: string; draft: boolean; url: string };

// patch 是这个文件的 unified diff 块 (不含文件头); 二进制或过大时托管方不给, added / removed 仍是托管方的计数
export type VcsPrFile = { path: string; status: VcsFileStatus; prev?: string; patch?: string; added: number; removed: number };

// 切点 vcs.pr.threads.read 的结果: PR 上的行评讨论串; root 是串第一条评论的 id, comments 是最近的评论 (含第一条), at 是毫秒时刻
export type VcsPrThreadComment = { id: number; author: string; body: string; at: number };
export type VcsPrThread = { id: string; root: number; path: string; line: number; outdated: boolean; resolved: boolean; comments: VcsPrThreadComment[] };
