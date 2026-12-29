import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { EmailAuthProvider, linkWithCredential, updateProfile, type User } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { CircleDoc, CircleInviteSecretDoc, MemberDoc } from '../types';
import { apiRequest } from '../utils/api';
import {
  COLOR_CHOICES,
  EMOJI_CHOICES,
  extractInviteCode,
  formatAccountHandle,
  mapAuthError,
  normalizeAccountToEmail,
} from '../utils/authHelpers';

interface CircleAdminModalProps {
  mode: 'switch' | 'create' | 'join' | 'admin' | 'profile';
  circles: CircleDoc[];
  activeCircle: CircleDoc | null;
  members: MemberDoc[];
  currentUid: string;
  user: User;
  onAuthUpdated: () => void;
  onClose: () => void;
  onSelectCircle: (circleId: string) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  initialInviteCode?: string;
}

export function CircleAdminModal({
  mode: initialMode,
  circles,
  activeCircle,
  members,
  currentUid,
  user,
  onAuthUpdated,
  onClose,
  onSelectCircle,
  onNotify,
  initialInviteCode = '',
}: CircleAdminModalProps) {
  const [tab, setTab] = useState(initialMode);
  const [circleName, setCircleName] = useState('');
  const [seedDemo, setSeedDemo] = useState(true);
  const [inviteCodeInput, setInviteCodeInput] = useState(initialInviteCode);
  const [busy, setBusy] = useState(false);

  const me = members.find((m) => m.uid === currentUid);
  const [nickname, setNickname] = useState(me?.nickname || user.displayName || '');
  const [avatarEmoji, setAvatarEmoji] = useState(me?.avatarEmoji || '🎉');
  const [avatarColor, setAvatarColor] = useState(me?.avatarColor || '#FF8A65');
  const [renameValue, setRenameValue] = useState(activeCircle?.name || '');

  // Account binding state (for anonymous -> account/password in-place upgrade)
  const [bindHandle, setBindHandle] = useState('');
  const [bindPassword, setBindPassword] = useState('');
  const [bindError, setBindError] = useState<string | null>(null);
  const [bindBusy, setBindBusy] = useState(false);

  const isOwner = activeCircle?.ownerId === currentUid;
  const isAdmin = Boolean(activeCircle && activeCircle.adminIds.includes(currentUid));
  const isGoogleUser = user.providerData.some((p) => p.providerId === 'google.com');

  const [inviteSecret, setInviteSecret] = useState<CircleInviteSecretDoc | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);

  useEffect(() => {
    if (!activeCircle || !isAdmin) {
      setInviteSecret(null);
      return;
    }
    let cancelled = false;
    let migrated = false;
    setInviteLoading(true);
    const secretRef = doc(db, 'circles', activeCircle.id, 'adminSecrets', 'invite');
    const unsub = onSnapshot(
      secretRef,
      (snap) => {
        if (cancelled) return;
        if (snap.exists()) {
          setInviteSecret(snap.data() as CircleInviteSecretDoc);
          setInviteLoading(false);
        } else if (!migrated) {
          migrated = true;
          apiRequest<CircleInviteSecretDoc>(`/api/circles/${activeCircle.id}/invite`)
            .then((res) => {
              if (!cancelled) {
                setInviteSecret({
                  inviteCode: res.inviteCode,
                  inviteEnabled: res.inviteEnabled,
                });
              }
            })
            .catch(() => {})
            .finally(() => {
              if (!cancelled) setInviteLoading(false);
            });
        } else {
          setInviteLoading(false);
        }
      },
      (err) => {
        setInviteLoading(false);
        handleFirestoreError(err, OperationType.GET, `circles/${activeCircle.id}/adminSecrets/invite`);
      }
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [activeCircle?.id, isAdmin]);

  const inviteCode = inviteSecret?.inviteCode || '';
  const inviteEnabled = inviteSecret?.inviteEnabled ?? true;

  const copyInviteLink = async () => {
    if (!activeCircle || !inviteCode) return;
    const url = `${window.location.origin}/?join=${inviteCode}`;
    const text = `来加入我们的好友组局看板「${activeCircle.name}」吧！\n邀请口令：${inviteCode}\n直达链接：${url}`;
    await navigator.clipboard.writeText(text);
    onNotify('已复制邀请链接与口令，直接发回微信群即可');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!circleName.trim() || busy) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ circleId: string }>('/api/circles', {
        method: 'POST',
        body: JSON.stringify({
          name: circleName.trim(),
          seedDemo,
          nickname: nickname.trim() || undefined,
          avatarEmoji,
          avatarColor,
        }),
      });
      onSelectCircle(res.circleId);
      onNotify('新圈子创建成功！快去邀请朋友吧');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建失败', true);
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const extracted = extractInviteCode(inviteCodeInput);
    if (extracted.length < 6 || busy) {
      onNotify('请输入或粘贴有效的圈子邀请口令', true);
      return;
    }
    setBusy(true);
    try {
      const res = await apiRequest<{ circleId: string }>('/api/circles/join', {
        method: 'POST',
        body: JSON.stringify({
          inviteCode: extracted,
          nickname: nickname.trim() || undefined,
          avatarEmoji,
          avatarColor,
        }),
      });
      onSelectCircle(res.circleId);
      onNotify('成功加入圈子！');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加入失败', true);
    } finally {
      setBusy(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNick = nickname.trim().slice(0, 30);
    if (!activeCircle || !cleanNick || busy) return;
    setBusy(true);
    const path = `circles/${activeCircle.id}/members/${currentUid}`;
    try {
      await updateDoc(doc(db, path), {
        nickname: cleanNick,
        avatarEmoji,
        avatarColor,
        lastSeenAt: serverTimestamp(),
      });
      await updateProfile(user, { displayName: cleanNick }).catch(() => {});
      onNotify('圈内昵称和头像已更新');
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setBusy(false);
    }
  };

  const handleBindAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bindBusy || !user.isAnonymous) return;
    const normalized = normalizeAccountToEmail(bindHandle);
    if (normalized.error || !normalized.email) {
      setBindError(normalized.error || '登录账号格式无效');
      return;
    }
    if (bindPassword.length < 6) {
      setBindError('登录密码至少需要 6 位字符。');
      return;
    }
    setBindError(null);
    setBindBusy(true);
    try {
      const credential = EmailAuthProvider.credential(normalized.email, bindPassword);
      await linkWithCredential(user, credential);
      await user.reload();
      setBindHandle('');
      setBindPassword('');
      onAuthUpdated();
      onNotify('已成功绑定登录账号，换设备也可登录回来！');
    } catch (err) {
      const mapped = mapAuthError(err, 'link');
      setBindError(mapped.message);
    } finally {
      setBindBusy(false);
    }
  };

  const runAdminAction = async (body: Record<string, any>, successMsg: string) => {
    if (!activeCircle || busy) return;
    setBusy(true);
    try {
      await apiRequest(`/api/circles/${activeCircle.id}/admin`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      onNotify(successMsg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败', true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#EFE9DF] max-h-[90vh] overflow-y-auto custom-scroll">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-base text-[#2D2A26]">
            {tab === 'switch' && '切换或管理圈子'}
            {tab === 'create' && '创建新的好友圈子'}
            {tab === 'join' && '通过口令加入圈子'}
            {tab === 'admin' && '圈子管理与权限'}
            {tab === 'profile' && '我的名片与账号安全'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation */}
        {activeCircle && (
          <div className="flex flex-wrap gap-1.5 bg-[#F5F1E9] p-1 rounded-2xl mb-4 text-xs">
            {(
              [
                ['switch', '我的圈子'],
                ['create', '建新圈'],
                ['join', '加圈子'],
                ['profile', '改名片'],
                ...(isAdmin ? [['admin', '权限管理'] as const] : []),
              ] as Array<readonly [typeof tab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 rounded-xl font-medium transition cursor-pointer ${
                  tab === id ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#847869]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {tab === 'switch' && (
          <div className="space-y-3">
            {circles.map((c) => {
              const active = c.id === activeCircle?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectCircle(c.id);
                    onClose();
                  }}
                  className={`w-full text-left flex items-center justify-between rounded-2xl p-3.5 border transition cursor-pointer ${
                    active
                      ? 'bg-[#FFF6F0] border-[#F6C4A4]'
                      : 'bg-[#FAF8F4] border-[#EDE6DA] hover:bg-[#F4EFE7]'
                  }`}
                >
                  <div>
                    <div className="font-bold text-sm text-[#2D2A26] flex items-center gap-1.5">
                      {c.name}
                      {c.ownerId === currentUid && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-[#FEF3C7] text-[#92400E]">圈主</span>
                      )}
                    </div>
                    <div className="text-xs text-[#8E8273] mt-0.5">
                      {c.memberIds.length} 位成员
                    </div>
                  </div>
                  {active && <Check className="w-4 h-4 text-[#FF7340]" />}
                </button>
              );
            })}
            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setTab('create')}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#FF7340] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" /> 创建新圈子
              </button>
              <button
                type="button"
                onClick={() => setTab('join')}
                className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33] text-xs font-semibold cursor-pointer"
              >
                <KeyRound className="w-4 h-4" /> 口令加入
              </button>
            </div>
          </div>
        )}

        {tab === 'create' && (
          <form onSubmit={handleCreate} className="space-y-4">
            <label className="block">
              <span className="text-xs font-medium text-[#6B6155]">圈子名称 *</span>
              <input
                type="text"
                required
                maxLength={60}
                value={circleName}
                onChange={(e) => setCircleName(e.target.value)}
                placeholder="例如：周五开黑小队 / 跨年滑雪群"
                className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-[#6B6155]">你在圈里的昵称（选填）</span>
              <input
                type="text"
                maxLength={30}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="例如：Lily / 老张"
                className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2.5 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-[#2D2A26]">初始化示例活动与数据</div>
                <div className="text-[11px] text-[#8E8273]">生成跨年局、每周开黑、崇礼滑雪投票 3 张可删改示例</div>
              </div>
              <input
                type="checkbox"
                checked={seedDemo}
                onChange={(e) => setSeedDemo(e.target.checked)}
                className="accent-[#FF7340] w-4 h-4 shrink-0"
              />
            </label>

            <button
              type="submit"
              disabled={busy || !circleName.trim()}
              className="w-full py-2.5 rounded-2xl bg-[#FF7340] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy ? '创建中...' : '创建并进入圈子'}
            </button>
          </form>
        )}

        {tab === 'join' && (
          <form onSubmit={handleJoin} className="space-y-4">
            <label className="block">
              <span className="text-xs font-medium text-[#6B6155]">邀请口令或微信群分享全文 *</span>
              <textarea
                rows={2}
                required
                maxLength={400}
                value={inviteCodeInput}
                onChange={(e) => setInviteCodeInput(e.target.value)}
                placeholder="例如：PK3XCJN2，或直接粘贴微信群邀请全文/链接"
                className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm text-[#2D2A26]"
              />
              {inviteCodeInput.trim() && extractInviteCode(inviteCodeInput) && (
                <span className="mt-1 block text-xs text-[#1E7A5B]">
                  已提取口令：<strong className="font-mono">{extractInviteCode(inviteCodeInput)}</strong>
                </span>
              )}
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[#6B6155]">你的圈内昵称（选填）</span>
              <input
                type="text"
                maxLength={30}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="方便朋友们一眼认出你"
                className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              disabled={busy || extractInviteCode(inviteCodeInput).length < 6}
              className="w-full py-2.5 rounded-2xl bg-[#2D2A26] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {busy ? '验证中...' : '加入该圈子'}
            </button>
          </form>
        )}

        {tab === 'profile' && activeCircle && (
          <div className="space-y-5">
            <form onSubmit={handleProfileSave} className="space-y-4">
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA]">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl text-white shadow-xs"
                  style={{ backgroundColor: avatarColor }}
                >
                  {avatarEmoji}
                </div>
                <div>
                  <div className="font-bold text-sm text-[#2D2A26]">{nickname || '未命名朋友'}</div>
                  <div className="text-xs text-[#8E8273]">
                    角色：{me?.role === 'owner' ? '圈主' : me?.role === 'co_admin' ? '协管员' : '圈内成员'}
                  </div>
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">昵称</span>
                <input
                  type="text"
                  required
                  maxLength={30}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </label>

              <div>
                <span className="text-xs font-medium text-[#6B6155]">头像 Emoji</span>
                <div className="flex flex-wrap gap-2 mt-1.5">
                  {EMOJI_CHOICES.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setAvatarEmoji(em)}
                      className={`w-9 h-9 rounded-xl text-lg flex items-center justify-center border cursor-pointer ${
                        avatarEmoji === em ? 'bg-[#FFF0E8] border-[#FF7340]' : 'bg-[#FAF8F4] border-[#EDE6DA]'
                      }`}
                    >
                      {em}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs font-medium text-[#6B6155]">头像背景色</span>
                <div className="flex flex-wrap gap-2 mt-1.5">
                  {COLOR_CHOICES.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() => setAvatarColor(col)}
                      className={`w-8 h-8 rounded-full border-2 cursor-pointer ${
                        avatarColor === col ? 'border-[#2D2A26] scale-110' : 'border-white'
                      }`}
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !nickname.trim()}
                className="w-full py-2.5 rounded-2xl bg-[#FF7340] text-white text-sm font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busy ? '保存中...' : '保存名片'}
              </button>
            </form>

            <div className="pt-4 border-t border-dashed border-[#EAE2D6]">
              {user.isAnonymous ? (
                <form
                  onSubmit={handleBindAccount}
                  className="rounded-2xl bg-[#FFFAF6] border border-[#F5D8C5] p-4 space-y-3"
                >
                  <div className="flex items-start gap-2">
                    <Lock className="w-4 h-4 text-[#C8532B] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-[#8F3E1E]">
                        绑定登录账号与密码（跨设备漫游）
                      </div>
                      <p className="text-xs text-[#9C5C3D] mt-0.5 leading-relaxed">
                        当前为免密本机账号。绑定后换手机或电脑也能登录回来，原有圈子与报名记录全部保留。
                      </p>
                    </div>
                  </div>
                  <label className="block">
                    <span className="text-xs font-medium text-[#6B6155]">
                      登录账号（用户名 / 手机号 / 邮箱）
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={bindHandle}
                      onChange={(e) => setBindHandle(e.target.value)}
                      placeholder="例如：ajie / 13800138000 / ajie@qq.com"
                      className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[#6B6155]">设置登录密码（至少 6 位）</span>
                    <input
                      type="password"
                      value={bindPassword}
                      onChange={(e) => setBindPassword(e.target.value)}
                      placeholder="请输入至少 6 位密码"
                      className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm text-[#2D2A26]"
                    />
                  </label>
                  {bindError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                    >
                      {bindError}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={bindBusy}
                    className="w-full py-2.5 rounded-xl bg-[#2D2A26] text-white text-xs font-bold hover:bg-[#433E38] disabled:opacity-60 cursor-pointer"
                  >
                    {bindBusy ? '绑定中...' : '确认绑定账号密码'}
                  </button>
                </form>
              ) : (
                <div className="rounded-2xl bg-[#ECF8F3] border border-[#BDE4D5] p-3.5 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#1E7A5B] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#1D7A5A] leading-relaxed min-w-0">
                    <div className="font-bold">账号安全已就绪</div>
                    <div className="mt-0.5 break-all">
                      {isGoogleUser
                        ? `登录方式：Google 账号（${user.email || '已绑定'}）`
                        : `已绑定登录账号：${formatAccountHandle(user.email)}（可在任意设备登录）`}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'admin' && activeCircle && isAdmin && (
          <div className="space-y-4">
            {/* Invite Controls */}
            <div className="rounded-2xl bg-[#FFF6F0] border border-[#F6C8AD] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#9C4221] flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5" /> 圈子邀请口令（仅管理员可见）
                </span>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    inviteEnabled
                      ? 'bg-[#ECF8F3] text-[#1E7A5B]'
                      : 'bg-[#FEE2E2] text-[#B91C1C]'
                  }`}
                >
                  {inviteLoading ? '加载中' : inviteEnabled ? '启用中' : '已停用'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-white px-3 py-2 rounded-xl border border-[#F1CFB9] font-mono text-sm font-bold tracking-widest text-center text-[#2D2A26]">
                  {inviteCode || (inviteLoading ? '······' : '暂未获取')}
                </code>
                <button
                  type="button"
                  disabled={!inviteCode}
                  onClick={copyInviteLink}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-[#FF7340] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5" /> 复制
                </button>
              </div>
              {isOwner && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAdminAction({ action: 'reset_invite' }, '已重置邀请口令，旧链接立即失效')}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-xl bg-white border border-[#EBC4AA] text-xs font-medium text-[#7C3E22] cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> 重置口令
                  </button>
                  <button
                    type="button"
                    disabled={busy || !inviteCode}
                    onClick={() =>
                      runAdminAction(
                        { action: 'toggle_invite', enabled: !inviteEnabled },
                        inviteEnabled ? '已停用邀请口令' : '已重新启用邀请口令'
                      )
                    }
                    className="flex-1 py-1.5 rounded-xl bg-white border border-[#EBC4AA] text-xs font-medium text-[#7C3E22] cursor-pointer disabled:opacity-50"
                  >
                    {inviteEnabled ? '停用口令' : '重新启用'}
                  </button>
                </div>
              )}
            </div>

            {/* Rename Circle */}
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={60}
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                className="flex-1 rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
                placeholder="圈子名称"
              />
              <button
                type="button"
                disabled={busy || !renameValue.trim()}
                onClick={() => runAdminAction({ action: 'rename_circle', name: renameValue.trim() }, '圈子名称已更新')}
                className="px-4 py-2 rounded-xl bg-[#2D2A26] text-white text-xs font-semibold cursor-pointer"
              >
                改名
              </button>
            </div>

            {/* Member Management */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-[#5C5347] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" /> 成员名单与角色（{members.filter((m) => !m.isRemoved).length}）
              </div>
              {members
                .filter((m) => !m.isRemoved)
                .map((m) => {
                  const targetIsOwner = m.uid === activeCircle.ownerId;
                  const targetIsCoAdmin = m.role === 'co_admin';
                  return (
                    <div
                      key={m.uid}
                      className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-8 h-8 rounded-full flex items-center justify-center text-sm text-white shrink-0"
                          style={{ backgroundColor: m.avatarColor }}
                        >
                          {m.avatarEmoji}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#2D2A26] truncate flex items-center gap-1">
                            {m.nickname}
                            {targetIsOwner && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E]">
                                <Crown className="w-2.5 h-2.5" /> 圈主
                              </span>
                            )}
                            {targetIsCoAdmin && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-[#E9F5FE] text-[#1D6FA5]">
                                <Shield className="w-2.5 h-2.5" /> 协管
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {!targetIsOwner && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isOwner && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: 'set_member_role',
                                    targetUid: m.uid,
                                    role: targetIsCoAdmin ? 'member' : 'co_admin',
                                  },
                                  targetIsCoAdmin ? '已取消协管员' : '已设为协管员'
                                )
                              }
                              className="px-2 py-1 rounded-lg bg-white border border-[#E5DDD0] text-[11px] font-medium text-[#5C5347] cursor-pointer"
                            >
                              {targetIsCoAdmin ? '降为成员' : '设为协管'}
                            </button>
                          )}
                          {(isOwner || !targetIsCoAdmin) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                runAdminAction(
                                  { action: 'remove_member', targetUid: m.uid },
                                  `已移除「${m.nickname}」并自动轮换邀请口令`
                                )
                              }
                              aria-label="移除成员"
                              className="p-1.5 rounded-lg text-[#A69A8B] hover:text-[#D14343] hover:bg-[#FEE2E2]/50 cursor-pointer"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {members.some((m) => m.isRemoved) && (
              <div className="space-y-2 pt-2 border-t border-dashed border-[#EDE6DA]">
                <div className="text-xs font-semibold text-[#8E8273]">
                  已移出成员（默认禁止凭口令重入）
                </div>
                {members
                  .filter((m) => m.isRemoved)
                  .map((m) => (
                    <div
                      key={m.uid}
                      className="flex items-center justify-between gap-2 rounded-2xl bg-[#F7F3EC] border border-[#EDE6DA] px-3 py-2 text-xs"
                    >
                      <span className="text-[#6B6155] truncate">{m.nickname}</span>
                      {isOwner ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAdminAction(
                              { action: 'unban_member', targetUid: m.uid },
                              `已解除「${m.nickname}」的重入限制，可用新口令重新加入`
                            )
                          }
                          className="px-2.5 py-1 rounded-lg bg-white border border-[#E5DDD0] text-[11px] font-medium text-[#5C5347] hover:border-[#FF7340] cursor-pointer shrink-0"
                        >
                          解除重入限制
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#8E8273] shrink-0">仅圈主可解除限制</span>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
