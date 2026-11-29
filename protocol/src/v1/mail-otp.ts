// 验证码提取 (#177): 移植自 HengXin666/HX-Email server/mail/verification (extract.py + patterns.py)。
// 思路: 先把网址, 邮箱, 长数字, 日期, 时间, 金额, 电话抹掉; 再把 4~8 位的候选 (纯数字, 分组数字 "129-458", 含数字的字母串)
// 按离 "验证码 / verification code / セキュリティコード ..." 多近打分, 离 "订单 / order / 日期 ..." 近的扣分;
// 最高分不到 7 或前两名只差 1 分就宁可不认 (宁缺毋滥)。安卓 MailExtract.kt 用同一套规则。

// 多语言提示词 (强): 出现就算上下文
const STRONG_TERMS = [
  "otp", "totp", "2fa code", "verification code", "verification number", "security code", "confirmation code", "authentication code", "authorization code",
  "one-time code", "one time code", "one-time password", "one time password", "one-time passcode", "passcode", "sign-in code", "sign in code",
  "login code", "log-in code", "access code", "activation code", "your code is", "your code:",
  "验证码", "驗證碼", "校验码", "校驗碼", "验证代码", "驗證代碼", "安全代码", "安全码", "安全碼", "确认码", "確認碼", "动态码", "动态密码", "動態密碼",
  "登录码", "登入码", "激活码", "一次性代码", "一次性密码", "一次性密碼", "一次性验证码",
  "セキュリティコード", "セキュリティ コード", "認証コード", "確認コード", "認証番号", "ワンタイムコード", "ワンタイムパスワード",
  "인증 코드", "인증코드", "인증번호", "확인 코드", "일회용 비밀번호",
  "código de verificación", "codigo de verificacion", "código de segurança", "codigo de seguranca", "code de vérification", "code de verification",
  "code de sécurité", "bestätigungscode", "bestaetigungscode", "verifizierungscode", "sicherheitscode", "codice di verifica", "codice di sicurezza",
  "verificatiecode", "beveiligingscode", "kod weryfikacyjny", "kod bezpieczeństwa", "код подтверждения", "проверочный код", "одноразовый код",
  "одноразовый пароль", "رمز التحقق", "كود التحقق", "رمز التأكيد", "رمز الأمان", "كلمة المرور لمرة واحدة", "doğrulama kodu", "guvenlik kodu",
  "güvenlik kodu", "tek kullanımlık kod", "kode keamanan", "kode verifikasi", "kode konfirmasi", "kode otp", "kod keselamatan", "kod pengesahan",
  "mã bảo mật", "mã xác minh", "mã xác nhận", "mã otp", "รหัสความปลอดภัย", "รหัสยืนยัน", "รหัสยืนยันตัวตน", "รหัส otp", "säkerhetskod",
  "verifieringskod", "sikkerhedskode", "bekræftelseskode", "sikkerhetskode", "bekreftelseskode", "varmistuskoodi", "turvakoodi", "vahvistuskoodi",
  "bezpečnostní kód", "bezpecnostni kod", "ověřovací kód", "overovaci kod", "biztonsági kód", "biztonsagi kod", "ellenőrző kód", "ellenorzo kod",
  "cod de securitate", "cod de verificare", "κωδικός ασφαλείας", "κωδικός επαλήθευσης", "код безпеки", "код підтвердження", "קוד אבטחה", "קוד אימות",
  "सुरक्षा कोड", "सत्यापन कोड", "ओटीपी",
];
// 弱提示词: 主题或开头像登录验证时才算 ("promo code: SAVE20" 不算)
const WEAK_TERMS = ["code is", "code:", "code：", "your code", "the code", "this code", "following code", "enter code", "use code", "enter this code", "use this code"];
const VERIFY_HINT = /verif|sign[- ]?in|log[- ]?in|登录|登入|验证|驗證|确认|confirm|authenticat|2fa|otp|security|安全|password|密码|コード|코드|código|code de/i;
const HINT_HEAD = 300;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 纯 ASCII 词两边不能紧挨字母 ("hotpot" 里的 otp 不算)
const termRe = (terms: string[]) =>
  new RegExp(
    [...terms]
      .sort((a, b) => b.length - a.length)
      .map((t) => (/^[\x20-\x7e]+$/.test(t) ? `(?<![A-Za-z])${escape(t)}${/[A-Za-z]$/.test(t) ? "(?![A-Za-z])" : ""}` : escape(t)))
      .join("|"),
    "gi",
  );
const STRONG = termRe(STRONG_TERMS);
const WEAK = termRe(WEAK_TERMS);
const NEGATIVE =
  /(?<![A-Za-z])(?:order|invoice|tracking|reference|ticket|customer|account|phone|mobile|date|time|price|amount|total|postal|zip|sku|card|cvv|cvc)(?![A-Za-z])|(?:订单|訂單|发票|發票|运单|運單|单号|參考|参考|日期|时间|時間|电话|電話|卡号|卡號|金额)|(?:注文|請求書|追跡|参照|日付|時刻|カード)/gi;
const TOKEN = /(?<![A-Za-z0-9])([A-Za-z0-9]{4,10})(?![A-Za-z0-9])/g;
const GROUPED = /(?<![A-Za-z0-9])(\d{1,4}(?:[ -]\d{1,4}){1,5})(?![A-Za-z0-9])/g;
const NOISE: RegExp[] = [
  /https?:\/\/[^\s<>"']+/gi,
  /[\w.+-]+@[\w.-]+\.\w+/g,
  /(?<!\d)\d{9,}(?!\d)/g,
  /(?<!\d)(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])(?!\d)/g,
  /(?<!\d)(?:0?[1-9]|[12]\d|3[01])[-/.](?:0?[1-9]|1[0-2])[-/.](?:\d{2}|(?:19|20)\d{2})(?!\d)/g,
  /(?<!\d)(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?!\d)/g,
  /[$€£¥￥]\s*\d[\d,.]*/g,
];
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const PHONE_DIGITS = 9;
const SEQUENCES = new Set(["012345", "123456", "234567", "345678", "456789", "567890", "987654", "876543", "765432", "654321", "543210"]);
const MIN_SCORE = 7;
const NEAR = 20;
const HAY_MAX = 6000;

type Cand = { code: string; display: string; start: number; end: number };

/** 统一写法: 全角转半角, 去零宽字符, 各国数字转 0-9, 合并空白。 */
export function normalizeOtpText(s: string): string {
  let out = "";
  for (const ch of s.normalize("NFKC")) {
    if (/\p{Cf}/u.test(ch)) continue;
    if (/\p{Nd}/u.test(ch) && !/[0-9]/.test(ch)) {
      // Unicode 的十进制数字都是连续 10 个一组: 往前数到这一组的 0
      const cp = ch.codePointAt(0)!;
      let v = 0;
      while (v < 9 && /\p{Nd}/u.test(String.fromCodePoint(cp - v - 1))) v++;
      out += String(v);
    } else out += ch;
  }
  return out
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 明显不是验证码: 全同数字, 年份, 四位时刻, 八位日期 (顺子在打分时看离提示词多近)。 */
export function isJunkCode(code: string): boolean {
  if (/^\d+$/.test(code) && new Set(code).size === 1) return true;
  if (/^\d{4}$/.test(code)) {
    const v = Number(code);
    if ((v >= 1900 && v <= 2100) || (Number(code.slice(0, 2)) <= 23 && Number(code.slice(2)) <= 59)) return true;
  }
  if (/^\d{8}$/.test(code)) {
    const y = Number(code.slice(0, 4));
    const m = Number(code.slice(4, 6));
    const d = Number(code.slice(6));
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) return true;
  }
  return false;
}

const blank = (s: string, re: RegExp) => s.replace(re, (m) => " ".repeat(m.length));

function denoise(text: string): string {
  let t = text;
  for (const re of NOISE) t = blank(t, re);
  return t.replace(PHONE, (m) => ((m.match(/\d/g)?.length ?? 0) >= PHONE_DIGITS ? " ".repeat(m.length) : m));
}

function candidates(text: string): Cand[] {
  const out: Cand[] = [];
  const taken: [number, number][] = [];
  for (const m of text.matchAll(GROUPED)) {
    const display = m[1] ?? "";
    const code = display.replace(/\D/g, "");
    const start = m.index ?? 0;
    if (code.length < 4 || code.length > 8 || isJunkCode(code)) continue;
    out.push({ code, display, start, end: start + display.length });
    taken.push([start, start + display.length]);
  }
  for (const m of text.matchAll(TOKEN)) {
    const display = m[1] ?? "";
    const start = m.index ?? 0;
    const end = start + display.length;
    if (taken.some(([a, b]) => start < b && end > a)) continue;
    const code = display.toUpperCase();
    if (!/\d/.test(code) || isJunkCode(code)) continue;
    if (/^\d+$/.test(code) || (code.length >= 4 && code.length <= 8)) out.push({ code, display, start, end });
  }
  return out;
}

function distance(c: Cand, spans: [number, number][]): number | undefined {
  let best: number | undefined;
  for (const [a, b] of spans) {
    if (c.start < b && c.end > a) return 0;
    const d = c.end <= a ? a - c.end : c.start - b;
    best = best === undefined ? d : Math.min(best, d);
  }
  return best;
}

const spans = (re: RegExp, s: string): [number, number][] => [...s.matchAll(re)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
const TRIM = /^[\s:：=\-*#]+|[\s:：=\-*#]+$/g;

/** 最可信的 4~8 位验证码; 拿不准返回 undefined。 */
export function extractCode(subject: string, body: string): string | undefined {
  const subj = normalizeOtpText(subject);
  const text = [subj, normalizeOtpText(body.slice(0, HAY_MAX))].filter(Boolean).join("\n");
  if (!text.trim()) return undefined;
  const clean = denoise(text);
  const ctx = spans(STRONG, clean);
  if (VERIFY_HINT.test(clean.slice(0, subj.length + HINT_HEAD))) ctx.push(...spans(WEAK, clean));
  // 负面词落在提示词里面不算 ("one-time passcode" 里的 time)
  const neg = spans(NEGATIVE, clean).filter(([a, b]) => !ctx.some(([x, y]) => a < y && b > x));
  const subjCtx = STRONG.test(subj);
  STRONG.lastIndex = 0;
  const best = new Map<string, [number, number]>();
  candidates(clean).forEach((c, i) => {
    let score = /^\d{6}$/.test(c.code) ? 3 : 2;
    if (c.code.length === 4 || c.code.length === 8) score -= 1;
    const d = distance(c, ctx);
    if (d !== undefined) score += d <= 4 ? 9 : d <= 20 ? 7 : d <= 60 ? 4 : d <= 120 ? 2 : 0;
    if (subjCtx) score += 2;
    if (subj && c.start <= subj.length) score += 3;
    const lineStart = text.lastIndexOf("\n", c.start) + 1;
    const lineEnd = text.indexOf("\n", c.end);
    if (text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).replace(TRIM, "") === c.display) score += 2;
    if (text.replace(TRIM, "") === c.display) score += 5;
    // 顺子 (123456) 多半是占位, 只有紧挨着提示词才认
    if (SEQUENCES.has(c.code) && (d === undefined || d > NEAR)) return;
    // 负面词只看同一行 ("…验证码 K7Q2ZP\n…account ID 88123" 不连坐)
    const n = distance(c, neg.filter(([a, b]) => a >= lineStart && (lineEnd < 0 || b <= lineEnd)));
    if (n !== undefined) score -= n <= 12 ? 10 : n <= 40 ? 5 : 0;
    if (score < MIN_SCORE) return;
    const prev = best.get(c.code);
    if (!prev || score > prev[0] || (score === prev[0] && -i > prev[1])) best.set(c.code, [score, -i]);
  });
  const ranked = [...best].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]);
  const [top, second] = ranked;
  if (!top) return undefined;
  if (second && top[1][0] - second[1][0] <= 1) return undefined;
  return top[0];
}

/** 有没有验证码的说法 (列表里没认出码时, 给 "可能是验证码信" 的提示用)。 */
export function hasOtpContext(s: string): boolean {
  const ok = STRONG.test(normalizeOtpText(s));
  STRONG.lastIndex = 0;
  return ok;
}
