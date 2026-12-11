import type { MailCategory, MailKind } from "@hx-aioa/protocol";
import { Briefcase, Clapperboard, Cloud, Code2, Gamepad2, GraduationCap, Inbox, KeyRound, Landmark, LayoutGrid, type LucideIcon, Megaphone, Package, Receipt, ShieldCheck, ShoppingBag, Users, Wallet, GitPullRequest, Mail } from "lucide-react";
import { AgentIcon } from "../../kit";

// 邮件页的图标表: 顶部分类标签与列表里的类型标
export const ALL_ICON = Inbox;
export const VENDORS_ICON = LayoutGrid;
export const CATEGORY_ICON: Record<MailCategory, LucideIcon> = {
  AI: AgentIcon,
  开发: Code2,
  云服务: Cloud,
  账号安全: ShieldCheck,
  金融: Wallet,
  购物: ShoppingBag,
  社交: Users,
  影音: Clapperboard,
  游戏: Gamepad2,
  办公: Briefcase,
  教育: GraduationCap,
  政务: Landmark,
  其他: Inbox,
};
export const categoryIcon = (k: string): LucideIcon => CATEGORY_ICON[k as MailCategory] ?? Mail;

// 内容类型的小标 (普通信不标)
export const KIND_MARK: Partial<Record<MailKind, { icon: LucideIcon; label: string; tone: string }>> = {
  otp: { icon: KeyRound, label: "验证码", tone: "text-brand" },
  bill: { icon: Receipt, label: "账单", tone: "text-warning" },
  shipping: { icon: Package, label: "物流", tone: "text-info" },
  github: { icon: GitPullRequest, label: "GitHub", tone: "text-muted-foreground" },
  marketing: { icon: Megaphone, label: "营销", tone: "text-muted-foreground" },
};

/** 列表按天分段: 今天 / 昨天 / 本周几 / 日期。 */
export function dayLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const t0 = new Date(now).setHours(0, 0, 0, 0);
  const day = 86_400_000;
  if (ts >= t0) return "今天";
  if (ts >= t0 - day) return "昨天";
  if (ts >= t0 - 6 * day) return `周${"日一二三四五六"[d.getDay()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? `${d.getMonth() + 1} 月 ${d.getDate()} 日` : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
