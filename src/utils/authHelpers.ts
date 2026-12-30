export const EMOJI_CHOICES = ['🎉', '🎮', '⛷️', '🍕', '🍻', '🏕️', '🎲', '🎧', '🌟', '🐱', '🦊', '🐼'];
export const COLOR_CHOICES = ['#FF8A65', '#4DB6AC', '#64B5F6', '#9575CD', '#F06292', '#FFB74D', '#81C784', '#A1887F'];

export const ACCOUNT_EMAIL_DOMAIN = 'account.lily-youju.cloud.run';

export interface InvitePreviewResult {
  valid: boolean;
  inviteCode?: string;
  circleName?: string;
  memberCount?: number;
  error?: string;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  shouldExpandCreds?: boolean;
}

export interface InAppBrowserInfo {
  isInApp: boolean;
  appName: string;
  isIOS: boolean;
  isAndroid: boolean;
}

export interface AuthErrorBannerInfo {
  message: string;
  hint?: string;
  suggestExternalBrowser?: boolean;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Normalizes a user-entered account handle (username, phone number, Chinese handle, or email)
 * into a Firebase Auth email identifier so no email verification code is needed.
 */
export function normalizeAccountToEmail(rawHandle: string): {
  email?: string;
  displayHandle?: string;
  error?: string;
} {
  const trimmed = rawHandle.trim();
  if (!trimmed) {
    return { error: '请输入登录账号（用户名、手机号或邮箱）' };
  }
  if (/\s/.test(trimmed)) {
    return { error: '登录账号不能包含空格' };
  }
  if (trimmed.includes('@')) {
    if (trimmed.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return { error: '邮箱格式不正确，请重新检查' };
    }
    const lowerEmail = trimmed.toLowerCase();
    return { email: lowerEmail, displayHandle: lowerEmail };
  }

  if (trimmed.length < 2 || trimmed.length > 32) {
    return { error: '账号长度需在 2 ~ 32 个字符之间' };
  }
  const lower = trimmed.toLowerCase();
  if (/^[a-z0-9_-]{2,32}$/.test(lower)) {
    return { email: `u.${lower}@${ACCOUNT_EMAIL_DOMAIN}`, displayHandle: trimmed };
  }
  const encoded = bytesToHex(new TextEncoder().encode(trimmed));
  if (encoded.length > 60) {
    return { error: '用户名过长，请精简至 10 个中文字符或 32 个英文字符以内' };
  }
  return { email: `x.${encoded}@${ACCOUNT_EMAIL_DOMAIN}`, displayHandle: trimmed };
}

/**
 * Converts a synthetic Firebase Auth email back into the user-friendly handle for display.
 */
export function formatAccountHandle(email?: string | null): string {
  if (!email) return '';
  const suffix = `@${ACCOUNT_EMAIL_DOMAIN}`;
  if (!email.toLowerCase().endsWith(suffix)) {
    return email;
  }
  const local = email.slice(0, email.length - suffix.length);
  if (local.startsWith('u.')) {
    return local.slice(2);
  }
  if (local.startsWith('x.')) {
    const bytes = hexToBytes(local.slice(2));
    if (bytes) {
      try {
        return new TextDecoder().decode(bytes);
      } catch {
        return local.slice(2);
      }
    }
  }
  return email;
}

/**
 * Extracts an uppercase invite code from a raw code, full URL, or WeChat invite message.
 */
export function extractInviteCode(raw: string): string {
  const input = String(raw || '').trim();
  if (!input) return '';

  const urlMatch = input.match(/[?&]join=([A-Za-z0-9]{6,16})/i);
  if (urlMatch) return urlMatch[1].toUpperCase();

  const labelMatch = input.match(/口令[：:\s]*([A-Za-z0-9]{6,16})/i);
  if (labelMatch) return labelMatch[1].toUpperCase();

  const compact = input.replace(/[\s-]+/g, '');
  if (/^[A-Za-z0-9]{6,16}$/.test(compact)) {
    return compact.toUpperCase();
  }

  const stripped = input.replace(/https?:\/\/\S+/gi, ' ');
  const tokenMatch = stripped.match(/[A-Za-z0-9]{6,16}/);
  return tokenMatch ? tokenMatch[0].toUpperCase() : '';
}

export async function fetchInvitePreview(rawInput: string): Promise<InvitePreviewResult> {
  const code = extractInviteCode(rawInput);
  if (!code || code.length < 6) {
    return { valid: false, error: '未识别到有效的 6~16 位邀请口令，请检查后重试' };
  }
  try {
    const res = await fetch(`/api/invites/${encodeURIComponent(code)}`);
    const data = (await res.json().catch(() => ({}))) as Partial<InvitePreviewResult>;
    if (!res.ok || !data.valid) {
      return {
        valid: false,
        inviteCode: code,
        error: data.error || '邀请口令无效或已停用，请向圈主确认',
      };
    }
    return {
      valid: true,
      inviteCode: data.inviteCode || code,
      circleName: data.circleName || '好友圈子',
      memberCount: typeof data.memberCount === 'number' ? data.memberCount : 0,
    };
  } catch {
    return { valid: false, inviteCode: code, error: '网络波动，口令验证失败，请稍后重试' };
  }
}

/**
 * Detects common App in-app browsers (WebViews) where Google sign-in popups or sessionStorage fail.
 * Note: `wxwork` must be checked before `micromessenger`; standalone `MQQBrowser` is intentionally excluded.
 */
export function detectInAppBrowser(userAgent?: string): InAppBrowserInfo {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  const isAndroid = /android/i.test(ua);

  const rules: Array<[RegExp, string]> = [
    [/wxwork/i, '企业微信'],
    [/micromessenger/i, '微信'],
    [/dingtalk/i, '钉钉'],
    [/lark|feishu/i, '飞书'],
    [/weibo/i, '微博'],
    [/xiaohongshu|xhs/i, '小红书'],
    [/\bqq\//i, 'QQ'],
    [/aweme|bytedancewebview|toutiaomicroapp/i, '抖音 / 今日头条'],
    [/alipayclient/i, '支付宝'],
    [/line\//i, 'LINE'],
    [/fban|fbav|instagram/i, '社交 App 内置浏览器'],
    [/;\s*wv\)/i, 'App 内置浏览器'],
  ];

  for (const [pattern, appName] of rules) {
    if (pattern.test(ua)) {
      return { isInApp: true, appName, isIOS, isAndroid };
    }
  }

  return { isInApp: false, appName: '', isIOS, isAndroid };
}

/**
 * Normalizes `127.0.0.1` to `localhost` while preserving path, query parameters, and hash.
 */
export function getStandaloneUrl(href?: string): string {
  const target = href ?? (typeof window !== 'undefined' ? window.location.href : '');
  if (!target) return '';
  try {
    const url = new URL(target);
    if (url.hostname === '127.0.0.1') {
      url.hostname = 'localhost';
    }
    return url.toString();
  } catch {
    return target;
  }
}

/**
 * Probes whether `window.sessionStorage` is readable and writable in the current browser context.
 */
export function isSessionStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const probeKey = '__youju_ss_probe__';
  try {
    window.sessionStorage.setItem(probeKey, '1');
    window.sessionStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies text to clipboard with an off-screen textarea fallback for restricted WebViews.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for restricted WebViews
  }
  if (typeof document === 'undefined' || !document.body) return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

export function mapAuthError(
  err: unknown,
  context: 'anonymous' | 'password' | 'link' | 'google' = 'password'
): {
  message: string;
  code: string;
  shouldExpandCreds?: boolean;
  hint?: string;
  suggestExternalBrowser?: boolean;
} {
  const code = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code
    : '';
  const rawMessage = typeof (err as { message?: unknown })?.message === 'string'
    ? (err as { message: string }).message
    : '';

  if (
    context === 'anonymous' &&
    (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation')
  ) {
    return {
      code,
      shouldExpandCreds: true,
      message: '当前未开启免密匿名登录，请填写下方「登录账号 + 密码」直接完成注册入圈。',
    };
  }

  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    /missing initial state|sessionstorage|storage-partitioned/i.test(rawMessage)
  ) {
    return {
      code,
      message: '当前浏览器环境禁用了会话存储（sessionStorage）或存在跨站存储隔离，导致 Google 登录状态丢失。',
      hint: '请回到应用首页，复制链接在系统浏览器（Safari / Chrome）中打开，并确认未开启「阻止所有 Cookie」或严格隐私拦截插件后重试。',
      suggestExternalBrowser: true,
    };
  }

  switch (code) {
    case 'auth/email-already-in-use':
    case 'auth/credential-already-in-use':
      return {
        code,
        message: '该登录账号已被使用，请换一个账号，或切换到「已有账号登录加入」。',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        code,
        message: '账号或密码不正确，请核对后再试。',
      };
    case 'auth/weak-password':
      return {
        code,
        message: '登录密码至少需要 6 位字符。',
      };
    case 'auth/invalid-email':
      return {
        code,
        message: '登录账号格式不正确，请使用用户名、手机号或有效邮箱。',
      };
    case 'auth/too-many-requests':
      return {
        code,
        message: '尝试次数过于频繁，请稍后再试。',
      };
    case 'auth/network-request-failed':
      return {
        code,
        message: '网络连接异常，请检查网络后重试。',
      };
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return {
        code,
        message: '当前登录方式尚未开启，请联系圈主在控制台启用。',
      };
    case 'auth/popup-blocked':
      return {
        code,
        message: '当前浏览器拦截了 Google 登录弹窗。',
        hint: '请在浏览器设置中允许弹窗，或复制链接在系统浏览器 / 新窗口中打开首页重试。',
        suggestExternalBrowser: true,
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Google 登录弹窗在完成授权前被关闭。',
        hint: '如非主动关闭，可能是内置浏览器不支持弹窗或切后台验证时页面被系统回收，建议在系统浏览器首页重试。',
        suggestExternalBrowser: true,
      };
    case 'auth/cancelled-popup-request':
      return {
        code,
        message: '已取消上一次未完成的登录弹窗，请重新点击 Google 登录。',
        suggestExternalBrowser: false,
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        message: '当前访问域名尚未完成 Google 登录授权或仍在生效中（通常约需 1 分钟）。',
        hint: '请稍后刷新页面重试，或在新窗口打开正式访问链接登录。',
        suggestExternalBrowser: true,
      };
    case 'auth/internal-error': {
      if (context === 'google') {
        return {
          code,
          message: 'Google 登录窗口通信异常，可能被内置浏览器或隐私设置拦截了会话存储。',
          hint: '建议复制当前链接，在系统浏览器（Safari / Chrome）首页打开后重试。',
          suggestExternalBrowser: true,
        };
      }
      return { code, message: '操作失败，请稍后重试。' };
    }
    default: {
      if (context === 'google') {
        return {
          code,
          message: 'Google 登录失败，请回到应用首页重试。',
          hint: '若在微信等 App 内打开或持续失败，请复制链接在 Safari / Chrome 浏览器中打开。',
          suggestExternalBrowser: true,
        };
      }
      if (err instanceof Error && err.message && !err.message.includes('Firebase:')) {
        return { code, message: err.message };
      }
      return { code, message: '操作失败，请稍后重试。' };
    }
  }
}
