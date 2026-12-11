import { MAIL_PREFS_DEFAULT, PATH_MAIL_PREFS, PATH_MAIL_RULES, type MailPrefs, type MailPrefsView, type MailRule, type MailRules } from "@hx-aioa/protocol";
import { api } from "./auth";

// 邮件显示偏好与自动转发规则 (#416, 对照安卓 chat/MailPrefs.kt): 存服务端, 各端共用; 整份读整份写
export const loadMailPrefs = async (): Promise<MailPrefsView> => (await api<MailPrefsView>(PATH_MAIL_PREFS)) ?? { ...MAIL_PREFS_DEFAULT, known: [] };
export const saveMailPrefs = (p: MailPrefs) => api<MailPrefsView>(PATH_MAIL_PREFS, { method: "PUT", body: JSON.stringify(p) });
export const loadMailRules = async (): Promise<MailRule[]> => (await api<MailRules>(PATH_MAIL_RULES))?.rules ?? [];
export const saveMailRules = (rules: MailRule[]) => api<MailRules>(PATH_MAIL_RULES, { method: "PUT", body: JSON.stringify({ rules } satisfies MailRules) });
