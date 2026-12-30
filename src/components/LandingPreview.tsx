import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CarFront,
  Check,
  CheckCircle2,
  CheckSquare,
  Compass,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  LogIn,
  MoreHorizontal,
  ReceiptText,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  COLOR_CHOICES,
  EMOJI_CHOICES,
  copyTextToClipboard,
  extractInviteCode,
  fetchInvitePreview,
  getStandaloneUrl,
  type AuthActionResult,
  type AuthErrorBannerInfo,
  type InAppBrowserInfo,
  type InvitePreviewResult,
} from '../utils/authHelpers';

interface LandingPreviewProps {
  pendingInviteCode?: string | null;
  onJoinWithNewAccount: (params: {
    inviteCode: string;
    nickname: string;
    avatarEmoji: string;
    avatarColor: string;
    bindAccount?: { handle: string; password: string };
  }) => Promise<AuthActionResult>;
  onLoginAndJoin: (params: {
    inviteCode: string;
    handle: string;
    password: string;
  }) => Promise<AuthActionResult>;
  onDailyLogin: (params: {
    handle: string;
    password: string;
  }) => Promise<AuthActionResult>;
  onDailyRegisterAndCreate: (params: {
    circleName: string;
    nickname: string;
    avatarEmoji: string;
    avatarColor: string;
    seedDemo: boolean;
    bindAccount?: { handle: string; password: string };
  }) => Promise<AuthActionResult>;
  onGoogleSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: AuthErrorBannerInfo | null;
  onClearAuthError: () => void;
  isEmbedded: boolean;
  inAppBrowser: InAppBrowserInfo;
}

interface InviteJoinFormProps {
  inviteCode: string;
  circleName: string;
  signingIn: boolean;
  onJoinWithNewAccount: LandingPreviewProps['onJoinWithNewAccount'];
  onLoginAndJoin: LandingPreviewProps['onLoginAndJoin'];
  onGoogleSignIn: LandingPreviewProps['onGoogleSignIn'];
  compact?: boolean;
}

function InviteJoinForm({
  inviteCode,
  circleName,
  signingIn,
  onJoinWithNewAccount,
  onLoginAndJoin,
  onGoogleSignIn,
  compact = false,
}: InviteJoinFormProps) {
  const [authTab, setAuthTab] = useState<'create' | 'login'>('create');
  const [nickname, setNickname] = useState('');
  const [avatarEmoji, setAvatarEmoji] = useState('🦊');
  const [avatarColor, setAvatarColor] = useState('#4DB6AC');
  const [bindEnabled, setBindEnabled] = useState(false);
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const busy = signingIn || submitting;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanNick = nickname.trim();
    if (!cleanNick) {
      setFormError('请先填写你在圈子里的昵称，方便朋友们认出你。');
      return;
    }
    if (bindEnabled) {
      if (handle.trim().length < 2) {
        setFormError('请填写至少 2 个字符的登录账号（用户名、手机号或邮箱）。');
        return;
      }
      if (password.length < 6) {
        setFormError('登录密码至少需要 6 位字符。');
        return;
      }
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await onJoinWithNewAccount({
        inviteCode,
        nickname: cleanNick,
        avatarEmoji,
        avatarColor,
        bindAccount: bindEnabled ? { handle: handle.trim(), password } : undefined,
      });
      if (!res.ok) {
        if (res.shouldExpandCreds) {
          setBindEnabled(true);
        }
        setFormError(res.error || '创建账号失败，请重试');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (handle.trim().length < 2 || password.length < 6) {
      setFormError('请输入登录账号和至少 6 位密码。');
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await onLoginAndJoin({
        inviteCode,
        handle: handle.trim(),
        password,
      });
      if (!res.ok) {
        setFormError(res.error || '登录失败，请核对账号密码');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1 bg-[#F5F1E9] p-1 rounded-2xl text-xs font-semibold">
        <button
          type="button"
          onClick={() => {
            setAuthTab('create');
            setFormError(null);
          }}
          className={`py-2 rounded-xl transition cursor-pointer ${
            authTab === 'create'
              ? 'bg-white text-[#2D2A26] shadow-xs'
              : 'text-[#847869] hover:text-[#2D2A26]'
          }`}
        >
          新朋友创建账号
        </button>
        <button
          type="button"
          onClick={() => {
            setAuthTab('login');
            setFormError(null);
          }}
          className={`py-2 rounded-xl transition cursor-pointer ${
            authTab === 'login'
              ? 'bg-white text-[#2D2A26] shadow-xs'
              : 'text-[#847869] hover:text-[#2D2A26]'
          }`}
        >
          已有账号登录加入
        </button>
      </div>

      {authTab === 'create' ? (
        <form onSubmit={handleCreateSubmit} className="space-y-3.5">
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA]">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl text-white shadow-xs shrink-0"
              style={{ backgroundColor: avatarColor }}
            >
              {avatarEmoji}
            </div>
            <label className="flex-1 min-w-0">
              <span className="text-xs font-semibold text-[#6B6155] block">你的圈内昵称 *</span>
              <input
                type="text"
                maxLength={30}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="朋友们怎么称呼你？如：阿杰"
                className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
              />
            </label>
          </div>

          <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
            <div>
              <div className="text-xs font-medium text-[#6B6155] mb-1.5">选择头像 Emoji</div>
              <div className="flex flex-wrap gap-1.5">
                {EMOJI_CHOICES.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setAvatarEmoji(em)}
                    className={`w-9 h-9 rounded-xl text-base flex items-center justify-center border transition cursor-pointer ${
                      avatarEmoji === em
                        ? 'bg-[#FFF0E8] border-[#FF7340] ring-1 ring-[#FF7340]/30'
                        : 'bg-[#FAF8F4] border-[#EDE6DA] hover:bg-[#F3EDE3]'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-[#6B6155] mb-1.5">头像底色</div>
              <div className="flex flex-wrap gap-2">
                {COLOR_CHOICES.map((col) => (
                  <button
                    key={col}
                    type="button"
                    aria-label={`选择头像底色 ${col}`}
                    onClick={() => setAvatarColor(col)}
                    className={`w-7 h-7 rounded-full border-2 transition cursor-pointer ${
                      avatarColor === col ? 'border-[#2D2A26] scale-110' : 'border-white shadow-xs'
                    }`}
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
            </div>
          </div>

          <label className="flex items-start justify-between gap-3 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] p-3 cursor-pointer">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#2D2A26]">
                🔐 顺便设置登录账号与密码（可选）
              </div>
              <div className="text-xs text-[#8E8273] mt-0.5 leading-relaxed">
                不勾也能马上用，本机自动记住你；勾上后换手机或电脑也能用账号登录回来。
              </div>
            </div>
            <input
              type="checkbox"
              checked={bindEnabled}
              onChange={(e) => {
                setBindEnabled(e.target.checked);
                setFormError(null);
              }}
              className="mt-0.5 w-4 h-4 accent-[#FF7340] shrink-0"
            />
          </label>

          {bindEnabled && (
            <div className="space-y-3 rounded-2xl bg-[#FFFAF6] border border-[#F5D8C5] p-3.5">
              <div className="text-xs font-bold text-[#8F3E1E]">设置跨设备登录凭证（免收验证码）</div>
              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">
                  登录账号（用户名 / 手机号 / 邮箱）*
                </span>
                <input
                  type="text"
                  maxLength={120}
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  placeholder="例如：ajie / 13800138000 / ajie@qq.com"
                  className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">登录密码（至少 6 位）*</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入至少 6 位密码"
                  className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
                />
              </label>
            </div>
          )}

          {formError && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-2xl bg-[#FF7340] text-white text-sm font-bold shadow-md shadow-[#FF7340]/20 hover:bg-[#EB612E] active:scale-[0.99] transition disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> 正在创建并加入...
              </>
            ) : (
              <>
                {bindEnabled
                  ? `注册账号并加入「${circleName}」`
                  : `一键创建账号并加入「${circleName}」`}
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          <div className="text-center text-xs text-[#8E8273]">
            无需 Google 账号 · {bindEnabled ? '注册后可在任意手机/电脑登录' : '下次同设备打开直进看板'}
          </div>
        </form>
      ) : (
        <form onSubmit={handleLoginSubmit} className="space-y-3.5">
          <p className="text-xs text-[#6B6155] leading-relaxed">
            之前已经创建过友局账号？直接输入账号与密码登录，系统会自动帮你加入「
            <strong>{circleName}</strong>」。
          </p>
          <label className="block">
            <span className="text-xs font-medium text-[#6B6155]">
              登录账号（用户名 / 手机号 / 邮箱）*
            </span>
            <input
              type="text"
              maxLength={120}
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="输入你之前设置的账号"
              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2.5 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-[#6B6155]">登录密码 *</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入登录密码"
              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2.5 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
            />
          </label>

          {formError && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3 rounded-2xl bg-[#2D2A26] text-white text-sm font-bold hover:bg-[#433E38] transition disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> 正在登录并加入...
              </>
            ) : (
              <>
                登录并加入「{circleName}」 <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      )}

      <div className="pt-3 border-t border-dashed border-[#EAE2D6] text-center">
        <button
          type="button"
          onClick={onGoogleSignIn}
          disabled={busy}
          className="text-xs text-[#8E8273] hover:text-[#2D2A26] underline underline-offset-4 cursor-pointer disabled:opacity-50"
        >
          已有原圈主账号？使用 Google 登录
        </button>
      </div>
    </div>
  );
}

export function LandingPreview({
  pendingInviteCode,
  onJoinWithNewAccount,
  onLoginAndJoin,
  onDailyLogin,
  onDailyRegisterAndCreate,
  onGoogleSignIn,
  signingIn,
  authError,
  onClearAuthError,
  isEmbedded,
  inAppBrowser,
}: LandingPreviewProps) {
  const [previewTab, setPreviewTab] = useState<'board' | 'calendar' | 'aa'>('board');
  const standaloneUrl = getStandaloneUrl();
  const hasDeepLinkParams = Boolean(
    pendingInviteCode ||
      (typeof window !== 'undefined' && /[?&](join|circle|event)=/i.test(window.location.search))
  );
  const browserRecommendation = inAppBrowser.isIOS
    ? 'Safari 浏览器'
    : inAppBrowser.isAndroid
      ? 'Chrome 或系统默认浏览器'
      : 'Safari / Chrome 系统浏览器';

  // In-app browser guidance & copy state
  const [showWebViewGuide, setShowWebViewGuide] = useState(false);
  const [dismissedWebViewBanner, setDismissedWebViewBanner] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyStandaloneUrl = useCallback(async () => {
    const ok = await copyTextToClipboard(standaloneUrl);
    if (ok) {
      setCopiedUrl(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedUrl(false);
        copyTimerRef.current = null;
      }, 2500);
    }
  }, [standaloneUrl]);

  const handleRequestGoogleSignIn = useCallback(async () => {
    if (inAppBrowser.isInApp) {
      setShowWebViewGuide(true);
      return;
    }
    await onGoogleSignIn();
  }, [inAppBrowser.isInApp, onGoogleSignIn]);

  const renderAuthErrorAlert = (compact = false) => {
    if (!authError) return null;
    const showRecoveryActions =
      isEmbedded || inAppBrowser.isInApp || Boolean(authError.suggestExternalBrowser);
    return (
      <div
        role="alert"
        className={`${compact ? 'rounded-xl p-3 text-xs' : 'mb-5 rounded-2xl px-4 py-3 text-sm'} bg-[#FFF8E6] border border-[#F2D59B] text-[#7A4F10] space-y-2.5`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className={`${compact ? 'w-3.5 h-3.5 mt-0.5' : 'w-4 h-4 mt-0.5'} shrink-0 text-[#B45309]`} />
            <div className="space-y-1 min-w-0">
              <p className="font-bold text-[#6E450A] leading-snug">{authError.message}</p>
              {authError.hint && (
                <p className={`${compact ? 'text-[11px]' : 'text-xs'} text-[#8A5B14] leading-relaxed`}>
                  {authError.hint}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClearAuthError}
            aria-label="关闭登录提示"
            className="shrink-0 w-6 h-6 rounded-full hover:bg-[#F6E2B3] flex items-center justify-center text-[#9C5C08] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {showRecoveryActions && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <button
              type="button"
              onClick={handleCopyStandaloneUrl}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[#EBC982] ${compact ? 'text-[11px]' : 'text-xs'} font-semibold text-[#8A4F08] hover:bg-[#FFFBF0] cursor-pointer`}
            >
              {copiedUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#1D7A5A]" />
                  已复制链接
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  复制当前链接
                </>
              )}
            </button>
            {inAppBrowser.isInApp && (
              <button
                type="button"
                onClick={() => setShowWebViewGuide(true)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#2D2A26] text-white ${compact ? 'text-[11px]' : 'text-xs'} font-semibold hover:bg-[#433E38] cursor-pointer`}
              >
                <Compass className="w-3.5 h-3.5" />
                查看浏览器打开步骤
              </button>
            )}
            {(!inAppBrowser.isInApp || isEmbedded) && (
              <a
                href={standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#2D2A26] text-white ${compact ? 'text-[11px]' : 'text-xs'} font-semibold hover:bg-[#433E38]`}
              >
                在新窗口打开登录 <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        )}
      </div>
    );
  };

  // Direct ?join=CODE preview state
  const [activeInviteCode, setActiveInviteCode] = useState<string>(pendingInviteCode || '');
  const [directPreview, setDirectPreview] = useState<InvitePreviewResult | null>(null);
  const [directLoading, setDirectLoading] = useState(Boolean(pendingInviteCode));
  const [retryCodeInput, setRetryCodeInput] = useState(pendingInviteCode || '');

  // Homepage Paste Invite Modal state
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [pasteLoading, setPasteLoading] = useState(false);
  const [pastePreview, setPastePreview] = useState<InvitePreviewResult | null>(null);

  // Daily Login / Register & Create Circle Modal state
  const [dailyModalTab, setDailyModalTab] = useState<null | 'login' | 'register'>(null);
  const [dailyHandle, setDailyHandle] = useState('');
  const [dailyPassword, setDailyPassword] = useState('');
  const [dailyCircleName, setDailyCircleName] = useState('');
  const [dailyNickname, setDailyNickname] = useState('');
  const [dailyEmoji, setDailyEmoji] = useState('🎉');
  const [dailyColor, setDailyColor] = useState('#FF8A65');
  const [dailySeedDemo, setDailySeedDemo] = useState(true);
  const [dailyBindEnabled, setDailyBindEnabled] = useState(true);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [dailySubmitting, setDailySubmitting] = useState(false);

  const loadDirectInvite = useCallback(async (raw: string) => {
    const code = extractInviteCode(raw);
    if (!code) {
      setDirectPreview({ valid: false, error: '未识别到有效的邀请口令，请重新检查链接或输入 8 位口令' });
      setDirectLoading(false);
      return;
    }
    setActiveInviteCode(code);
    setDirectLoading(true);
    const result = await fetchInvitePreview(code);
    setDirectPreview(result);
    if (result.valid && result.inviteCode) {
      setActiveInviteCode(result.inviteCode);
    }
    setDirectLoading(false);
  }, []);

  useEffect(() => {
    if (pendingInviteCode) {
      setRetryCodeInput(pendingInviteCode);
      loadDirectInvite(pendingInviteCode);
    }
  }, [pendingInviteCode, loadDirectInvite]);

  const verifyPasteText = useCallback(async (raw: string) => {
    if (!raw.trim()) {
      setPastePreview(null);
      setPasteLoading(false);
      return;
    }
    const code = extractInviteCode(raw);
    if (!code) {
      setPastePreview({ valid: false, error: '未识别到 6~16 位邀请口令，请粘贴完整链接或口令' });
      setPasteLoading(false);
      return;
    }
    setPasteLoading(true);
    const result = await fetchInvitePreview(code);
    setPastePreview(result);
    setPasteLoading(false);
  }, []);

  // Debounced extraction when typing/editing inside Paste Modal
  useEffect(() => {
    if (!showPasteModal) return;
    if (!pasteInput.trim()) {
      setPastePreview(null);
      return;
    }
    const timer = window.setTimeout(() => {
      verifyPasteText(pasteInput);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [pasteInput, showPasteModal, verifyPasteText]);

  const handleDailyLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signingIn || dailySubmitting) return;
    if (dailyHandle.trim().length < 2 || dailyPassword.length < 6) {
      setDailyError('请输入登录账号和至少 6 位密码。');
      return;
    }
    setDailyError(null);
    setDailySubmitting(true);
    try {
      const res = await onDailyLogin({
        handle: dailyHandle.trim(),
        password: dailyPassword,
      });
      if (!res.ok) {
        setDailyError(res.error || '登录失败，请核对账号密码');
      }
    } finally {
      setDailySubmitting(false);
    }
  };

  const handleDailyRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signingIn || dailySubmitting) return;
    if (!dailyCircleName.trim()) {
      setDailyError('请填写新圈子名称。');
      return;
    }
    if (!dailyNickname.trim()) {
      setDailyError('请填写你在圈里的昵称。');
      return;
    }
    if (dailyBindEnabled) {
      if (dailyHandle.trim().length < 2) {
        setDailyError('请填写至少 2 个字符的登录账号（用户名、手机号或邮箱）。');
        return;
      }
      if (dailyPassword.length < 6) {
        setDailyError('登录密码至少需要 6 位字符。');
        return;
      }
    }
    setDailyError(null);
    setDailySubmitting(true);
    try {
      const res = await onDailyRegisterAndCreate({
        circleName: dailyCircleName.trim(),
        nickname: dailyNickname.trim(),
        avatarEmoji: dailyEmoji,
        avatarColor: dailyColor,
        seedDemo: dailySeedDemo,
        bindAccount: dailyBindEnabled
          ? { handle: dailyHandle.trim(), password: dailyPassword }
          : undefined,
      });
      if (!res.ok) {
        if (res.shouldExpandCreds) {
          setDailyBindEnabled(true);
        }
        setDailyError(res.error || '创建失败，请重试');
      }
    } finally {
      setDailySubmitting(false);
    }
  };

  const scrapbookPreview = (
    <div className="scrapbook-card rounded-3xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-dashed border-[#EAE2D6] pb-3 flex-wrap">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full bg-[#FFF0E8] text-[#C8532B] text-xs font-semibold">
            👀 示例手账预览
          </span>
          <span className="text-sm font-bold text-[#2D2A26]">跨年滑雪小分队</span>
        </div>
        <div className="flex bg-[#F5F1E9] p-1 rounded-full text-xs">
          {(
            [
              ['board', '组局卡片'],
              ['calendar', '休假重合'],
              ['aa', 'AA结算'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPreviewTab(id)}
              className={`px-3 py-1 rounded-full font-medium transition cursor-pointer ${
                previewTab === id
                  ? 'bg-white text-[#2D2A26] shadow-xs'
                  : 'text-[#847869] hover:text-[#2D2A26]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {previewTab === 'board' && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[#F5D0B9] bg-[#FFFAF6] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="px-2 py-0.5 rounded-full bg-[#FFF0E8] text-[#C8532B] text-xs font-semibold">
                  ✨ 跨年聚会
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#2D2A26] text-white text-xs font-medium">
                  置顶
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-xs font-medium">
                  🔒 已锁定时间
                </span>
              </div>
              <span className="text-xs font-semibold text-[#C8532B]">● 2 条新动态</span>
            </div>
            <div className="font-bold text-base text-[#2D2A26]">跨年别墅桌游火锅局</div>
            <div className="text-xs text-[#6B6155]">
              12月31日(周四) 18:00 - 次日 02:00 · 莫干山路 88 号小院
            </div>
            <div className="flex flex-wrap gap-2 pt-1 text-xs">
              <span className="px-2.5 py-1 rounded-xl bg-white border border-[#EFE7DB]">
                🙋 7人参加（含+1）
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-white border border-[#EFE7DB]">
                ⏰ 晚到1 · 早走1
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-[#E9F5FE] text-[#1D6FA5]">
                🚗 顺路余1位
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-[#F2ECFE] text-[#6A3EC8]">
                🎒 物资5/6已认领
              </span>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[#DDD1F8] bg-[#FCFAFF] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-full bg-[#F2ECFE] text-[#6A3EC8] text-xs font-semibold">
                  🎮 游戏开黑
                </span>
                <span className="text-xs text-[#7D6C9B]">循环活动</span>
              </div>
              <div className="font-bold text-sm text-[#2D2A26]">每周五晚固定开黑夜</div>
              <div className="text-xs text-[#6B6155]">每周五 20:30 · 按期独立报名</div>
            </div>

            <div className="rounded-2xl border border-[#C6E2F9] bg-[#F7FBFF] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-full bg-[#E9F5FE] text-[#1D6FA5] text-xs font-semibold">
                  ⛷️ 滑雪出游
                </span>
                <span className="text-xs text-[#1D6FA5]">凑时间投票中</span>
              </div>
              <div className="font-bold text-sm text-[#2D2A26]">一月崇礼周末滑雪团</div>
              <div className="text-xs text-[#6B6155]">3 个候选周末 · 01/16 已有 5 人休假</div>
            </div>
          </div>
        </div>
      )}

      {previewTab === 'calendar' && (
        <div className="space-y-3">
          <div className="text-xs text-[#6B6155] flex items-center justify-between gap-2 flex-wrap">
            <span>点击多人重合日期，一键发起新组局</span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#DDF5EA] inline-block" /> 1~2人
              <span className="w-2.5 h-2.5 rounded-sm bg-[#55C595] inline-block ml-1" /> 4人+
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
            {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
              <div key={d} className="text-[#968B7C] font-medium py-1">
                {d}
              </div>
            ))}
            {[
              { d: 28, n: 0 },
              { d: 29, n: 1 },
              { d: 30, n: 2 },
              { d: 31, n: 6 },
              { d: 1, n: 5 },
              { d: 2, n: 4 },
              { d: 3, n: 2 },
              { d: 4, n: 0 },
              { d: 5, n: 1 },
              { d: 6, n: 0 },
              { d: 7, n: 1 },
              { d: 8, n: 4 },
              { d: 9, n: 5 },
              { d: 10, n: 3 },
            ].map((cell) => (
              <div
                key={`${cell.d}-${cell.n}`}
                className={`rounded-xl py-2.5 border transition ${
                  cell.n >= 4
                    ? 'bg-[#42B883] border-[#339E6E] text-white font-bold shadow-xs'
                    : cell.n >= 2
                    ? 'bg-[#CCF0E0] border-[#A7E3C8] text-[#175940] font-semibold'
                    : cell.n === 1
                    ? 'bg-[#EDF9F3] border-[#D4F0E3] text-[#286B51]'
                    : 'bg-[#FAF8F4] border-[#F0EAE0] text-[#9C9183]'
                }`}
              >
                <div>{cell.d}</div>
                <div className="text-xs opacity-90">{cell.n > 0 ? `${cell.n}人` : '·'}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {previewTab === 'aa' && (
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-[#FFF6F0] p-3 text-center">
              <div className="text-xs text-[#9E6B53]">活动总支出</div>
              <div className="text-base sm:text-lg font-extrabold text-[#C8532B] mt-0.5">
                ¥1,440
              </div>
            </div>
            <div className="rounded-2xl bg-[#F4F0E8] p-3 text-center">
              <div className="text-xs text-[#7D7162]">基准人均</div>
              <div className="text-base sm:text-lg font-extrabold text-[#2D2A26] mt-0.5">
                ¥240
              </div>
            </div>
            <div className="rounded-2xl bg-[#ECF8F3] p-3 text-center">
              <div className="text-xs text-[#3B7D65]">最少转账</div>
              <div className="text-base sm:text-lg font-extrabold text-[#1E7A5B] mt-0.5">
                2 笔
              </div>
            </div>
          </div>
          <div className="rounded-2xl border border-[#EFE9DF] bg-[#FCFBF8] p-3 space-y-2 text-xs">
            <div className="font-semibold text-[#5E5448]">推荐转账结算（可一键复制发群里）</div>
            <div className="flex items-center justify-between bg-white rounded-xl px-3 py-2 border border-[#F0E9DE]">
              <span>阿杰 → 转给 老张</span>
              <span className="font-bold text-[#C8532B]">¥240.00</span>
            </div>
            <div className="flex items-center justify-between bg-white rounded-xl px-3 py-2 border border-[#F0E9DE]">
              <span>小美(+1) → 转给 老张</span>
              <span className="font-bold text-[#C8532B]">¥480.00</span>
            </div>
          </div>
        </div>
      )}

      {!pendingInviteCode && (
        <div className="text-center pt-1">
          <button
            type="button"
            onClick={() => {
              setDailyError(null);
              setDailyModalTab('register');
            }}
            className="text-xs text-[#8E8273] hover:text-[#FF6D38] transition cursor-pointer"
          >
            无需 Google 账号，点击创建自己的专属圈子 →
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen paper-grid flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 backdrop-blur-md bg-[#FAF8F4]/85 border-b border-[#EDE6DA]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#FF8252] text-white flex items-center justify-center text-lg shadow-sm shrink-0">
              🎉
            </div>
            <div className="min-w-0">
              <div className="font-bold text-[17px] leading-tight tracking-tight text-[#2D2A26] truncate">
                友局 <span className="font-medium text-[#9B8E7E] text-sm">GatherBoard</span>
              </div>
              <div className="text-xs text-[#8E8273] hidden sm:block">
                好朋友的日程日历与组局手账
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!pendingInviteCode && (
              <button
                type="button"
                onClick={() => setShowPasteModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-[#E5DDD0] text-[#3F3A33] text-xs sm:text-sm font-semibold hover:bg-[#F7F3EC] transition cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 text-[#FF7340]" />
                口令入圈
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setDailyError(null);
                setDailyModalTab('login');
              }}
              disabled={signingIn}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#2D2A26] text-white text-xs sm:text-sm font-semibold hover:bg-[#433E38] active:scale-[0.98] transition disabled:opacity-60 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              账号登录
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-6 sm:py-10">
        {inAppBrowser.isInApp && !dismissedWebViewBanner && (
          <div className="mb-5 rounded-2xl bg-[#FFF4EC] border border-[#F6C8AA] px-4 py-3 text-xs sm:text-sm text-[#7A3418] space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <Compass className="w-4 h-4 shrink-0 mt-0.5 text-[#EA6230]" />
                <p className="leading-relaxed">
                  检测到你正在「<strong>{inAppBrowser.appName}</strong>」内置浏览器中打开：邀请口令入圈与账号密码登录可直接使用；若需使用 <strong>Google 登录</strong>，请先点击右上角「<span className="font-mono font-bold">···</span>」选择在系统浏览器（{browserRecommendation}）中打开，避免出现 <code className="px-1 py-0.5 rounded bg-white/80 text-[11px] font-mono">missing initial state</code> 报错。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDismissedWebViewBanner(true)}
                aria-label="关闭内置浏览器提示"
                className="shrink-0 w-6 h-6 rounded-full hover:bg-[#FBDCC7] flex items-center justify-center text-[#9A4420] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                onClick={handleCopyStandaloneUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[#F4C2A1] text-xs font-semibold text-[#8F3E1E] hover:bg-[#FFF9F4] cursor-pointer"
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#1D7A5A]" />
                    已复制链接
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    复制当前链接
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowWebViewGuide(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FF7340] text-white text-xs font-semibold hover:bg-[#EB612E] cursor-pointer"
              >
                查看打开步骤 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {isEmbedded && !authError && !inAppBrowser.isInApp && (
          <div className="mb-5 rounded-2xl bg-[#FFF8E6] border border-[#F2D59B] px-4 py-3 text-xs sm:text-sm text-[#7A4F10] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p>如在预览窗口中无法弹出 Google 登录框，请在新标签页打开后登录。</p>
            <a
              href={standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium underline underline-offset-4 text-[#9C5C08] shrink-0"
            >
              在新窗口打开登录 <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {renderAuthErrorAlert(false)}

        {pendingInviteCode ? (
          /* Direct Invite Link View (?join=CODE) */
          <div className="grid lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            <div className="lg:col-span-6 scrapbook-card rounded-3xl p-5 sm:p-6 space-y-5">
              {directLoading ? (
                <div className="py-10 text-center space-y-3">
                  <Loader2 className="w-7 h-7 animate-spin text-[#FF7340] mx-auto" />
                  <div className="text-sm font-semibold text-[#2D2A26]">
                    正在验证邀请口令 <span className="font-mono">{activeInviteCode}</span> ...
                  </div>
                </div>
              ) : directPreview?.valid ? (
                <>
                  <div className="rounded-2xl bg-[#FFF4EC] border border-[#F8CDB0] p-4 flex items-start gap-3">
                    <div className="text-2xl shrink-0">💌</div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[#8F3E1E]">
                          好友邀请你加入圈子
                        </span>
                        <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-lg bg-white border border-[#F6C8AA] text-[#8F3E1E]">
                          {directPreview.inviteCode}
                        </span>
                      </div>
                      <h1 className="text-xl font-extrabold text-[#2D2A26] leading-snug">
                        「{directPreview.circleName}」
                      </h1>
                      <p className="text-xs text-[#7D4B33]">
                        口令已验证有效 · 已有 {directPreview.memberCount ?? 0} 位成员，无需 Google
                        账号即可直接加入
                      </p>
                    </div>
                  </div>

                  <InviteJoinForm
                    inviteCode={directPreview.inviteCode || activeInviteCode}
                    circleName={directPreview.circleName || '好友圈子'}
                    signingIn={signingIn}
                    onJoinWithNewAccount={onJoinWithNewAccount}
                    onLoginAndJoin={onLoginAndJoin}
                    onGoogleSignIn={handleRequestGoogleSignIn}
                  />
                </>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-4 space-y-1.5">
                    <div className="text-sm font-bold text-[#B91C1C] flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      邀请口令暂时无法使用
                    </div>
                    <p className="text-xs text-[#991B1B] leading-relaxed">
                      {directPreview?.error || '口令不存在或已停用，请向圈主获取最新邀请口令。'}
                    </p>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      loadDirectInvite(retryCodeInput);
                    }}
                    className="space-y-3"
                  >
                    <label className="block">
                      <span className="text-xs font-medium text-[#6B6155]">
                        重新输入邀请口令或粘贴微信群邀请文案
                      </span>
                      <input
                        type="text"
                        value={retryCodeInput}
                        onChange={(e) => setRetryCodeInput(e.target.value)}
                        placeholder="例如：PK3XCJN2"
                        className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2.5 text-sm text-[#2D2A26]"
                      />
                    </label>
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-2xl bg-[#FF7340] text-white text-sm font-bold hover:bg-[#EB612E] cursor-pointer"
                    >
                      重新验证口令
                    </button>
                  </form>

                  <div className="pt-3 border-t border-dashed border-[#EAE2D6] flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setDailyError(null);
                        setDailyModalTab('login');
                      }}
                      className="text-[#2D2A26] font-semibold hover:underline cursor-pointer"
                    >
                      已有账号？直接登录
                    </button>
                    <button
                      type="button"
                      onClick={handleRequestGoogleSignIn}
                      className="text-[#8E8273] hover:text-[#2D2A26] underline underline-offset-4 cursor-pointer"
                    >
                      使用 Google 登录
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 space-y-4">
              {scrapbookPreview}
              <div className="grid grid-cols-2 gap-3">
                {[
                  {
                    icon: CalendarDays,
                    label: '友局日程日历',
                    desc: '融合空闲热力与活动日程',
                    color: 'text-[#1E7A5B] bg-[#ECF8F3]',
                  },
                  {
                    icon: CarFront,
                    label: '顺路拼车占座',
                    desc: '实时余位不超员',
                    color: 'text-[#1D6FA5] bg-[#E9F5FE]',
                  },
                  {
                    icon: CheckSquare,
                    label: '物资待办认领',
                    desc: '带牌带吃的防漏带',
                    color: 'text-[#6A3EC8] bg-[#F2ECFE]',
                  },
                  {
                    icon: ReceiptText,
                    label: '按需 AA 算账',
                    desc: '自动最少转账方案',
                    color: 'text-[#C8532B] bg-[#FFF0E8]',
                  },
                ].map((feat) => (
                  <div
                    key={feat.label}
                    className="scrapbook-card rounded-2xl p-3 flex items-start gap-2.5"
                  >
                    <div className={`p-2 rounded-xl shrink-0 ${feat.color}`}>
                      <feat.icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#2D2A26]">{feat.label}</div>
                      <div className="text-xs text-[#8A7E70] mt-0.5">{feat.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          /* Standard Homepage View */
          <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-5 space-y-6">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ECF8F3] border border-[#BDE4D5] text-[#1D7A5A] text-xs font-medium">
                <Sparkles className="w-3.5 h-3.5" />
                无需 Google 账号 · 微信点开即用
              </div>

              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[#2D2A26] leading-[1.22]">
                把大家的休假、拼车、带吃的和 AA 账单，
                <span className="text-[#FF6D38]">摊在一张看板上</span>
              </h1>

              <p className="text-[15px] text-[#6B6155] leading-relaxed">
                约跨年别墅、组织周末滑雪、每周五固定开黑打游戏——先看谁哪天有空重合，再一键发起组局，晚到早退、顺路空位、桌游酒水分工、活动后 AA 结算全都清清楚楚。
              </p>

              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPasteModal(true)}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#FF7340] text-white font-semibold shadow-md shadow-[#FF7340]/25 hover:bg-[#EB612E] active:scale-[0.98] transition cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  我有邀请口令
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDailyError(null);
                    setDailyModalTab('register');
                  }}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white border border-[#E5DDD0] text-[#3F3A33] font-medium hover:bg-[#F7F3EC] transition cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-[#FF7340]" />
                  创建我的好友圈
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                {[
                  {
                    icon: CalendarDays,
                    label: '友局日程日历',
                    desc: '融合空闲热力与活动日程',
                    color: 'text-[#1E7A5B] bg-[#ECF8F3]',
                  },
                  {
                    icon: CarFront,
                    label: '顺路拼车占座',
                    desc: '实时余位不超员',
                    color: 'text-[#1D6FA5] bg-[#E9F5FE]',
                  },
                  {
                    icon: CheckSquare,
                    label: '物资待办认领',
                    desc: '带牌带吃的防漏带',
                    color: 'text-[#6A3EC8] bg-[#F2ECFE]',
                  },
                  {
                    icon: ReceiptText,
                    label: '按需 AA 算账',
                    desc: '自动最少转账方案',
                    color: 'text-[#C8532B] bg-[#FFF0E8]',
                  },
                ].map((feat) => (
                  <div
                    key={feat.label}
                    className="scrapbook-card rounded-2xl p-3 flex items-start gap-2.5"
                  >
                    <div className={`p-2 rounded-xl shrink-0 ${feat.color}`}>
                      <feat.icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#2D2A26]">{feat.label}</div>
                      <div className="text-xs text-[#8A7E70] mt-0.5">{feat.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">{scrapbookPreview}</div>
          </div>
        )}
      </main>

      {/* Paste WeChat Invite Modal */}
      {showPasteModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPasteModal(false);
          }}
        >
          <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#EFE9DF] max-h-[90vh] overflow-y-auto custom-scroll space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-1.5 rounded-xl bg-[#FFF4EC] text-[#C8532B]">
                  <KeyRound className="w-4 h-4" />
                </span>
                <h2 className="font-bold text-base text-[#2D2A26]">粘贴邀请口令加入圈子</h2>
              </div>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setShowPasteModal(false)}
                className="p-1.5 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">
                  直接粘贴微信群邀请全文、直达链接，或 8 位邀请口令
                </span>
                <textarea
                  rows={3}
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text');
                    if (text) {
                      window.setTimeout(() => verifyPasteText(text), 0);
                    }
                  }}
                  placeholder="例如：PK3XCJN2，或整段「来加入我们的好友组局看板…」"
                  className="mt-1.5 w-full rounded-2xl border border-[#E5DDD0] bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
                />
              </label>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#8E8273]">
                  {pasteInput.trim() && extractInviteCode(pasteInput)
                    ? `已提取口令：${extractInviteCode(pasteInput)}`
                    : '自动识别链接与口令'}
                </span>
                <button
                  type="button"
                  onClick={() => verifyPasteText(pasteInput)}
                  disabled={pasteLoading || !pasteInput.trim()}
                  className="px-3.5 py-1.5 rounded-xl bg-[#2D2A26] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {pasteLoading ? '验证中...' : '验证口令'}
                </button>
              </div>
            </div>

            {pasteLoading && (
              <div className="rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] p-4 flex items-center justify-center gap-2 text-xs text-[#6B6155]">
                <Loader2 className="w-4 h-4 animate-spin text-[#FF7340]" />
                正在查询圈子信息...
              </div>
            )}

            {!pasteLoading && pastePreview && !pastePreview.valid && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C] flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{pastePreview.error}</span>
              </div>
            )}

            {!pasteLoading && pastePreview?.valid && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-[#ECF8F3] border border-[#BDE4D5] p-3.5 flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-[#1D7A5A] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#1D7A5A] truncate">
                      已识别圈子：「{pastePreview.circleName}」
                    </div>
                    <div className="text-xs text-[#2B6E56] mt-0.5">
                      口令 <span className="font-mono font-bold">{pastePreview.inviteCode}</span> ·{' '}
                      {pastePreview.memberCount ?? 0} 位成员
                    </div>
                  </div>
                </div>

                <InviteJoinForm
                  inviteCode={pastePreview.inviteCode || extractInviteCode(pasteInput)}
                  circleName={pastePreview.circleName || '好友圈子'}
                  signingIn={signingIn}
                  onJoinWithNewAccount={onJoinWithNewAccount}
                  onLoginAndJoin={onLoginAndJoin}
                  onGoogleSignIn={handleRequestGoogleSignIn}
                  compact
                />
                {renderAuthErrorAlert(true)}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Daily Login / Register & Create Circle Modal */}
      {dailyModalTab && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDailyModalTab(null);
          }}
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#EFE9DF] max-h-[90vh] overflow-y-auto custom-scroll space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-base text-[#2D2A26]">
                {dailyModalTab === 'login' ? '登录回到我的好友圈' : '创建账号并新建圈子'}
              </h2>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setDailyModalTab(null)}
                className="p-1.5 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 bg-[#F5F1E9] p-1 rounded-2xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setDailyModalTab('login');
                  setDailyError(null);
                }}
                className={`py-2 rounded-xl transition cursor-pointer ${
                  dailyModalTab === 'login' ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#847869]'
                }`}
              >
                账号密码登录
              </button>
              <button
                type="button"
                onClick={() => {
                  setDailyModalTab('register');
                  setDailyError(null);
                }}
                className={`py-2 rounded-xl transition cursor-pointer ${
                  dailyModalTab === 'register'
                    ? 'bg-white text-[#2D2A26] shadow-xs'
                    : 'text-[#847869]'
                }`}
              >
                注册并自建新圈
              </button>
            </div>

            {dailyModalTab === 'login' ? (
              <form onSubmit={handleDailyLoginSubmit} className="space-y-3.5">
                <label className="block">
                  <span className="text-xs font-medium text-[#6B6155]">
                    登录账号（用户名 / 手机号 / 邮箱）
                  </span>
                  <input
                    type="text"
                    maxLength={120}
                    value={dailyHandle}
                    onChange={(e) => setDailyHandle(e.target.value)}
                    placeholder="例如：ajie / 13800138000"
                    className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2.5 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#6B6155]">登录密码</span>
                  <input
                    type="password"
                    value={dailyPassword}
                    onChange={(e) => setDailyPassword(e.target.value)}
                    placeholder="请输入登录密码"
                    className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2.5 text-sm text-[#2D2A26] focus:outline-none focus:border-[#FF7340]"
                  />
                </label>

                {dailyError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                  >
                    {dailyError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={signingIn || dailySubmitting}
                  className="w-full py-3 rounded-2xl bg-[#FF7340] text-white text-sm font-bold hover:bg-[#EB612E] disabled:opacity-60 cursor-pointer"
                >
                  {signingIn || dailySubmitting ? '登录中...' : '登录进入看板'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleDailyRegisterSubmit} className="space-y-3.5">
                <label className="block">
                  <span className="text-xs font-medium text-[#6B6155]">新圈子名称 *</span>
                  <input
                    type="text"
                    maxLength={60}
                    value={dailyCircleName}
                    onChange={(e) => setDailyCircleName(e.target.value)}
                    placeholder="例如：周末桌游小队 / 16成长计划"
                    className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm text-[#2D2A26]"
                  />
                </label>

                <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA]">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center text-xl text-white shrink-0"
                    style={{ backgroundColor: dailyColor }}
                  >
                    {dailyEmoji}
                  </div>
                  <label className="flex-1 min-w-0">
                    <span className="text-xs font-medium text-[#6B6155] block">你的昵称 *</span>
                    <input
                      type="text"
                      maxLength={30}
                      value={dailyNickname}
                      onChange={(e) => setDailyNickname(e.target.value)}
                      placeholder="例如：Lily / 小明"
                      className="mt-0.5 w-full rounded-lg border border-[#E5DDD0] bg-white px-2.5 py-1.5 text-sm text-[#2D2A26]"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {EMOJI_CHOICES.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setDailyEmoji(em)}
                      className={`w-8 h-8 rounded-lg text-base flex items-center justify-center border cursor-pointer ${
                        dailyEmoji === em
                          ? 'bg-[#FFF0E8] border-[#FF7340]'
                          : 'bg-[#FAF8F4] border-[#EDE6DA]'
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  {COLOR_CHOICES.map((col) => (
                    <button
                      key={col}
                      type="button"
                      aria-label={`选择颜色 ${col}`}
                      onClick={() => setDailyColor(col)}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                        dailyColor === col ? 'border-[#2D2A26] scale-110' : 'border-white'
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>

                <label className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2.5 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#2D2A26]">初始化示例活动与数据</div>
                    <div className="text-xs text-[#8E8273]">生成 3 张可删改的示例组局</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={dailySeedDemo}
                    onChange={(e) => setDailySeedDemo(e.target.checked)}
                    className="accent-[#FF7340] w-4 h-4 shrink-0"
                  />
                </label>

                <label className="flex items-start justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2.5 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#2D2A26]">
                      🔐 设置登录账号与密码（推荐）
                    </div>
                    <div className="text-xs text-[#8E8273]">方便换设备继续管理圈子</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={dailyBindEnabled}
                    onChange={(e) => {
                      setDailyBindEnabled(e.target.checked);
                      setDailyError(null);
                    }}
                    className="mt-0.5 accent-[#FF7340] w-4 h-4 shrink-0"
                  />
                </label>

                {dailyBindEnabled && (
                  <div className="space-y-2.5 rounded-2xl bg-[#FFFAF6] border border-[#F5D8C5] p-3">
                    <input
                      type="text"
                      maxLength={120}
                      value={dailyHandle}
                      onChange={(e) => setDailyHandle(e.target.value)}
                      placeholder="登录账号（用户名 / 手机号 / 邮箱）"
                      className="w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26]"
                    />
                    <input
                      type="password"
                      value={dailyPassword}
                      onChange={(e) => setDailyPassword(e.target.value)}
                      placeholder="设置登录密码（至少 6 位）"
                      className="w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26]"
                    />
                  </div>
                )}

                {dailyError && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                  >
                    {dailyError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={signingIn || dailySubmitting}
                  className="w-full py-3 rounded-2xl bg-[#FF7340] text-white text-sm font-bold hover:bg-[#EB612E] disabled:opacity-60 cursor-pointer"
                >
                  {signingIn || dailySubmitting ? '创建中...' : '创建账号并新建圈子'}
                </button>
              </form>
            )}

            {renderAuthErrorAlert(true)}

            <div className="pt-3 border-t border-dashed border-[#EAE2D6] flex flex-wrap items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDailyModalTab(null);
                  setShowPasteModal(true);
                }}
                className="text-[#8F3E1E] font-semibold hover:underline cursor-pointer"
              >
                ← 我有邀请口令
              </button>
              <button
                type="button"
                onClick={handleRequestGoogleSignIn}
                disabled={signingIn}
                className="text-[#8E8273] hover:text-[#2D2A26] underline underline-offset-4 cursor-pointer"
              >
                使用 Google 登录
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visual In-App Browser Guidance Modal */}
      {showWebViewGuide && (
        <div
          className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWebViewGuide(false);
          }}
        >
          <div className="fixed top-3 right-4 z-[61] pointer-events-none inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#FF7340] text-white text-xs font-bold shadow-lg animate-bounce">
            <span>点右上角「···」选默认浏览器打开</span>
            <ArrowUpRight className="w-4 h-4 shrink-0" />
          </div>

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="webview-guide-title"
            className="rounded-t-3xl sm:rounded-3xl bg-[#FAF8F4] border border-[#EAE2D6] max-w-md w-full p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-[#FFF4EC] border border-[#F6C8AA] text-[#EA6230] flex items-center justify-center shrink-0">
                  <Compass className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 id="webview-guide-title" className="text-base font-extrabold text-[#2D2A26] leading-snug">
                    在系统浏览器中完成 Google 登录
                  </h2>
                  <p className="text-[11px] text-[#8E8273] mt-0.5">
                    当前环境：{inAppBrowser.appName || 'App 内置浏览器'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWebViewGuide(false)}
                aria-label="关闭引导弹层"
                className="shrink-0 w-8 h-8 rounded-full hover:bg-[#EDE6DA] flex items-center justify-center text-[#6B6155] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#5E5449] leading-relaxed">
              「{inAppBrowser.appName || '当前 App'}」内置浏览器会拦截登录弹窗或清空会话状态，直接点登录容易出现英文报错（<code className="px-1 py-0.5 rounded bg-white border border-[#EAE2D6] text-[11px] font-mono">missing initial state</code>）。按下面 3 步操作即可顺利登录：
            </p>

            <ol className="space-y-2.5">
              <li className="rounded-2xl bg-white border border-[#EAE2D6] px-3.5 py-2.5 flex items-center gap-3">
                <span className="w-6 h-6 rounded-full bg-[#FF7340] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="text-xs text-[#2D2A26] leading-relaxed flex flex-wrap items-center gap-1">
                  <span>点击屏幕右上角</span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#FAF8F4] border border-[#E5DDD0] font-bold">
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </span>
                  <span>菜单按钮</span>
                </div>
              </li>
              <li className="rounded-2xl bg-white border border-[#EAE2D6] px-3.5 py-2.5 flex items-center gap-3">
                <span className="w-6 h-6 rounded-full bg-[#FF7340] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="text-xs text-[#2D2A26] leading-relaxed">
                  选择 <strong>「在默认浏览器中打开」</strong>（推荐 {browserRecommendation}）
                </div>
              </li>
              <li className="rounded-2xl bg-white border border-[#EAE2D6] px-3.5 py-2.5 flex items-center gap-3">
                <span className="w-6 h-6 rounded-full bg-[#FF7340] text-white text-xs font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="text-xs text-[#2D2A26] leading-relaxed">
                  等系统浏览器打开<strong>本应用首页</strong>后，再点击「使用 Google 登录」（请勿在报错页中途外跳）
                </div>
              </li>
            </ol>

            <div className="rounded-2xl bg-white border border-[#EAE2D6] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#6B6155]">当前页面链接</span>
                {hasDeepLinkParams && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#ECF8F3] border border-[#BDE4D5] text-[#1D7A5A]">
                    已完整保留当前邀请口令 / 活动直达参数
                  </span>
                )}
              </div>
              <div className="rounded-xl bg-[#FAF8F4] border border-[#EDE6DA] px-2.5 py-2 font-mono text-[11px] text-[#5E5449] truncate">
                {standaloneUrl}
              </div>
              <button
                type="button"
                onClick={handleCopyStandaloneUrl}
                className={`w-full py-2.5 rounded-2xl text-sm font-bold transition inline-flex items-center justify-center gap-2 cursor-pointer ${
                  copiedUrl
                    ? 'bg-[#1D7A5A] text-white hover:bg-[#17664B]'
                    : 'bg-[#FF7340] text-white hover:bg-[#EB612E]'
                }`}
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-4 h-4" />
                    已复制！去浏览器地址栏粘贴打开
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    一键复制当前链接
                  </>
                )}
              </button>
            </div>

            <div className="rounded-2xl bg-[#ECF8F3] border border-[#BDE4D5] px-3.5 py-2.5 text-[11px] text-[#1D5E46] leading-relaxed">
              💡 不想切浏览器？受邀朋友或已设密码的成员可直接使用「口令入圈 / 账号密码登录」，在{inAppBrowser.appName || '当前 App'}内即可顺畅使用。
            </div>

            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => {
                  setShowWebViewGuide(false);
                  void onGoogleSignIn();
                }}
                disabled={signingIn}
                className="text-xs text-[#8E8273] hover:text-[#2D2A26] underline underline-offset-4 cursor-pointer disabled:opacity-50"
              >
                仍尝试在当前窗口直接用 Google 登录
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
