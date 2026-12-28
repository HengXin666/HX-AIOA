import { MAIL_PREFS_DEFAULT, PATH_MAIL_DESTS, PATH_MAIL_PREFS, PATH_MAIL_RULES, type MailDestInput, type MailDests, type MailPrefs, type MailPrefsView, type MailRule, type MailRules } from "@hx-aioa/protocol";
import { api } from "./auth";

// 邮件显示偏好与自动转发规则 (#416, 对照安卓 chat/MailPrefs.kt): 存服务端, 各端共用; 整份读整份写
export const loadMailPrefs = async (): Promise<MailPrefsView> => (await api<MailPrefsView>(PATH_MAIL_PREFS)) ?? { ...MAIL_PREFS_DEFAULT, known: [] };
export const saveMailPrefs = (p: MailPrefs) => api<MailPrefsView>(PATH_MAIL_PREFS, { method: "PUT", body: JSON.stringify(p) });
export const loadMailRules = async (): Promise<MailRule[]> => (await api<MailRules>(PATH_MAIL_RULES))?.rules ?? [];
export const saveMailRules = (rules: MailRule[]) => api<MailRules>(PATH_MAIL_RULES, { method: "PUT", body: JSON.stringify({ rules } satisfies MailRules) });
// 转发目标邮箱 (#2284): 服务端查 CF; 没配令牌时 error 给原因, 编辑器改为手填
export const loadMailDests = async (): Promise<MailDests> => (await api<MailDests>(PATH_MAIL_DESTS)) ?? { dests: [] };
export const addMailDest = async (email: string): Promise<MailDests> => (await api<MailDests>(PATH_MAIL_DESTS, { method: "POST", body: JSON.stringify({ email } satisfies MailDestInput) })) ?? { dests: [] };
