import assert from "node:assert/strict";
import { test } from "node:test";
import { extractCode, hasOtpContext } from "@hx-aioa/protocol";

// 用例来自 HengXin666/HX-Email server/tests/test_verification_extract.py (#177)
const HIT: [string, string, string][] = [
  ["セキュリティ コード: 327333", "", "327333"],
  ["", "セキュリティ コード: 327333", "327333"],
  ["رمز التحقق: ٣٢٧٣٣٣", "", "327333"],
  ["Su código de verificación es 327333.", "", "327333"],
  ["Ihr Bestätigungscode lautet 327333.", "", "327333"],
  ["Your verification code is A7B9C2.", "", "A7B9C2"],
  ["Your verification code is 129-458.", "", "129458"],
  ["Gunakan kode keamanan berikut untuk akun Microsoft pribadi Anda. Kode keamanan: 666419 Hanya masukkan kode ini di situs web resmi.", "Kode keamanan akun Microsoft pribadi", "666419"],
  ["Mã bảo mật: 555111. Vui lòng không chia sẻ.", "Mã bảo mật tài khoản Microsoft", "555111"],
  ["รหัสความปลอดภัย: 777333 โปรดอย่าแชร์", "รหัสความปลอดภัยบัญชี Microsoft", "777333"],
  ["Säkerhetskod: 444222. Dela inte.", "Säkerhetskod Microsoft-konto", "444222"],
  ["Κωδικός ασφαλείας: 321654.", "Κωδικός ασφαλείας λογαριασμού Microsoft", "321654"],
  ["קוד אבטחה: 147258.", "קוד אבטחה חשבון Microsoft", "147258"],
  ["सुरक्षा कोड: 258369 कृपया साझा न करें", "Microsoft खाता सुरक्षा कोड", "258369"],
  ["您的验证码是 385172, 10 分钟内有效。", "登录验证", "385172"],
];

test("验证码: 多语言与各种形状 (HX-Email 用例)", () => {
  for (const [body, subject, want] of HIT) assert.equal(extractCode(subject, body), want, `${subject} | ${body}`);
});

test("验证码: 全角数字与零宽字符", () => {
  assert.equal(extractCode("", "セキュリティ　コード：\n３２７\u200b３３３"), "327333");
});

test("验证码: 离提示词最近的胜过参考号", () => {
  assert.equal(extractCode("", "Reference ID 871623 is for support only. Your verification code is 327333 and expires in ten minutes."), "327333");
});

test("验证码: 常见的非验证码数字不认", () => {
  const MISS: [string, string][] = [
    ["Order 327333 was shipped today.", "Order update"],
    ["Order number 327333 was shipped today.", "Your verification code"],
    ["The appointment is 2026-08-09 at 13:52.", "Your verification code"],
    ["Call support at +1 (800) 555-0199.", "Security code assistance"],
    ["Open https://example.test/verify/327333 to continue.", "Verification link"],
    ["Card security code: 4829", "Payment confirmation"],
    ["Welcome to our newsletter.", "Welcome"],
    ["Use promo code: SAVE20 at checkout", "Black Friday"],
  ];
  for (const [body, subject] of MISS) assert.equal(extractCode(subject, body), undefined, `${subject} | ${body}`);
});

test("验证码: 两个同样可能时不认", () => {
  assert.equal(extractCode("", "Verification code: 327333 or verification code: 719284"), undefined);
});

test("验证码: 上下文判断", () => {
  assert.equal(hasOtpContext("セキュリティ コード: 327333"), true);
  assert.equal(hasOtpContext("Order 327333 was shipped"), false);
});
