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

export function mapAuthError(
  err: unknown,
  context: 'anonymous' | 'password' | 'link' | 'google' = 'password'
): { message: string; code: string; shouldExpandCreds?: boolean } {
  const code = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code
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
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/unauthorized-domain':
      return {
        code,
        message: '当前窗口拦截了登录弹窗或域名尚在生效中，请点击右侧在新窗口打开重试。',
      };
    default: {
      if (context === 'google') {
        return { code, message: 'Google 登录失败，请稍后重试。' };
      }
      if (err instanceof Error && err.message && !err.message.includes('Firebase:')) {
        return { code, message: err.message };
      }
      return { code, message: '操作失败，请稍后重试。' };
    }
  }
}
