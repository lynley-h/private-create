import { CalendarDays, CarFront, CheckSquare, Sparkles, ReceiptText, Users, ArrowRight, ExternalLink } from 'lucide-react';
import { useState } from 'react';

interface LandingPreviewProps {
  onSignIn: () => void;
  signingIn: boolean;
  authError: string | null;
  pendingInviteCode?: string | null;
  isEmbedded: boolean;
}

export function LandingPreview({
  onSignIn,
  signingIn,
  authError,
  pendingInviteCode,
  isEmbedded,
}: LandingPreviewProps) {
  const [previewTab, setPreviewTab] = useState<'board' | 'calendar' | 'aa'>('board');
  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '';

  return (
    <div className="min-h-screen paper-grid flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 backdrop-blur-md bg-[#FAF8F4]/85 border-b border-[#EDE6DA]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-[#FF8252] text-white flex items-center justify-center text-lg shadow-sm">
              🎉
            </div>
            <div>
              <div className="font-bold text-[17px] leading-tight tracking-tight text-[#2D2A26]">
                友局 <span className="font-medium text-[#9B8E7E] text-sm">GatherBoard</span>
              </div>
              <div className="text-[11px] text-[#8E8273] hidden sm:block">好朋友的日程日历与组局手账</div>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#2D2A26] text-white text-sm font-medium hover:bg-[#433E38] active:scale-[0.98] transition disabled:opacity-60 cursor-pointer"
          >
            <span className="w-4 h-4 rounded-full bg-white text-[#2D2A26] flex items-center justify-center text-[11px] font-bold">
              G
            </span>
            {signingIn ? '登录中...' : 'Google 登录开始'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-12">
        {pendingInviteCode && (
          <div className="mb-6 rounded-2xl bg-[#FFF4EC] border border-[#F8CDB0] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-[#8F3E1E]">
              <span className="text-lg">💌</span>
              <span>
                你收到了一个圈子邀请口令 <strong className="font-mono bg-white px-2 py-0.5 rounded-lg border border-[#F6C8AA]">{pendingInviteCode}</strong>，登录后即可自动加入！
              </span>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#FF7340] text-white text-sm font-medium hover:bg-[#EA6230] cursor-pointer"
            >
              立即登录加入 <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {(authError || isEmbedded) && (
          <div className="mb-6 rounded-2xl bg-[#FFF8E6] border border-[#F2D59B] px-4 py-3 text-sm text-[#7A4F10] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              {authError ? (
                <p>登录提示：{authError}</p>
              ) : (
                <p>如在预览窗口中无法弹出 Google 登录框，请在新标签页打开后登录。</p>
              )}
            </div>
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

        <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left Hero */}
          <div className="lg:col-span-5 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ECF8F3] border border-[#BDE4D5] text-[#1D7A5A] text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              告别微信群刷屏 · 每次聚会轻松安排妥当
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
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2.5 px-6 py-3 rounded-2xl bg-[#FF7340] text-white font-semibold shadow-md shadow-[#FF7340]/25 hover:bg-[#EB612E] active:scale-[0.98] transition cursor-pointer"
              >
                {signingIn ? '正在打开登录...' : '登录创建我的好友圈'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white border border-[#E5DDD0] text-[#3F3A33] font-medium hover:bg-[#F7F3EC] transition cursor-pointer"
              >
                <Users className="w-4 h-4 text-[#7C7164]" />
                我有邀请口令
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-3">
              {[
                { icon: CalendarDays, label: '友局日程日历', desc: '融合空闲热力与活动日程', color: 'text-[#1E7A5B] bg-[#ECF8F3]' },
                { icon: CarFront, label: '顺路拼车占座', desc: '实时余位不超员', color: 'text-[#1D6FA5] bg-[#E9F5FE]' },
                { icon: CheckSquare, label: '物资待办认领', desc: '带牌带吃的防漏带', color: 'text-[#6A3EC8] bg-[#F2ECFE]' },
                { icon: ReceiptText, label: '按需 AA 算账', desc: '自动最少转账方案', color: 'text-[#C8532B] bg-[#FFF0E8]' },
              ].map((feat) => (
                <div key={feat.label} className="scrapbook-card rounded-2xl p-3 flex items-start gap-2.5">
                  <div className={`p-2 rounded-xl shrink-0 ${feat.color}`}>
                    <feat.icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#2D2A26]">{feat.label}</div>
                    <div className="text-[11px] text-[#8A7E70] mt-0.5">{feat.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Interactive Scrapbook Preview */}
          <div className="lg:col-span-7">
            <div className="scrapbook-card rounded-3xl p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-dashed border-[#EAE2D6] pb-3">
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
                        <span className="px-2 py-0.5 rounded-full bg-[#FFF0E8] text-[#C8532B] text-[11px] font-semibold">✨ 跨年聚会</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#2D2A26] text-white text-[11px] font-medium">置顶</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-medium">🔒 已锁定时间</span>
                      </div>
                      <span className="text-xs font-semibold text-[#C8532B]">● 2 条新动态</span>
                    </div>
                    <div className="font-bold text-base text-[#2D2A26]">跨年别墅桌游火锅局</div>
                    <div className="text-xs text-[#6B6155]">12月31日(周四) 18:00 - 次日 02:00 · 莫干山路 88 号小院</div>
                    <div className="flex flex-wrap gap-2 pt-1 text-xs">
                      <span className="px-2.5 py-1 rounded-xl bg-white border border-[#EFE7DB]">🙋 7人参加（含+1）</span>
                      <span className="px-2.5 py-1 rounded-xl bg-white border border-[#EFE7DB]">⏰ 晚到1 · 早走1</span>
                      <span className="px-2.5 py-1 rounded-xl bg-[#E9F5FE] text-[#1D6FA5]">🚗 顺路余1位</span>
                      <span className="px-2.5 py-1 rounded-xl bg-[#F2ECFE] text-[#6A3EC8]">🎒 物资5/6已认领</span>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-[#DDD1F8] bg-[#FCFAFF] p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded-full bg-[#F2ECFE] text-[#6A3EC8] text-[11px] font-semibold">🎮 游戏开黑</span>
                        <span className="text-[11px] text-[#7D6C9B]">循环活动</span>
                      </div>
                      <div className="font-bold text-sm text-[#2D2A26]">每周五晚固定开黑夜</div>
                      <div className="text-xs text-[#6B6155]">每周五 20:30 · 按期独立报名</div>
                    </div>

                    <div className="rounded-2xl border border-[#C6E2F9] bg-[#F7FBFF] p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="px-2 py-0.5 rounded-full bg-[#E9F5FE] text-[#1D6FA5] text-[11px] font-semibold">⛷️ 滑雪出游</span>
                        <span className="text-[11px] text-[#1D6FA5]">凑时间投票中</span>
                      </div>
                      <div className="font-bold text-sm text-[#2D2A26]">一月崇礼周末滑雪团</div>
                      <div className="text-xs text-[#6B6155]">3 个候选周末 · 01/16 已有 5 人休假</div>
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'calendar' && (
                <div className="space-y-3">
                  <div className="text-xs text-[#6B6155] flex items-center justify-between">
                    <span>点击多人重合日期，一键发起新组局</span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#DDF5EA] inline-block" /> 1~2人
                      <span className="w-2.5 h-2.5 rounded-sm bg-[#55C595] inline-block ml-1" /> 4人+
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
                    {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
                      <div key={d} className="text-[#968B7C] font-medium py-1">{d}</div>
                    ))}
                    {[
                      { d: 28, n: 0 }, { d: 29, n: 1 }, { d: 30, n: 2 }, { d: 31, n: 6 },
                      { d: 1, n: 5 }, { d: 2, n: 4 }, { d: 3, n: 2 },
                      { d: 4, n: 0 }, { d: 5, n: 1 }, { d: 6, n: 0 }, { d: 7, n: 1 },
                      { d: 8, n: 4 }, { d: 9, n: 5 }, { d: 10, n: 3 },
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
                        <div className="text-[10px] opacity-90">{cell.n > 0 ? `${cell.n}人空` : '·'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {previewTab === 'aa' && (
                <div className="space-y-3 text-sm">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-2xl bg-[#FFF6F0] p-3 text-center">
                      <div className="text-[11px] text-[#9E6B53]">活动总支出</div>
                      <div className="text-lg font-extrabold text-[#C8532B] mt-0.5">¥1,440.00</div>
                    </div>
                    <div className="rounded-2xl bg-[#F4F0E8] p-3 text-center">
                      <div className="text-[11px] text-[#7D7162]">基准人均</div>
                      <div className="text-lg font-extrabold text-[#2D2A26] mt-0.5">¥240.00</div>
                    </div>
                    <div className="rounded-2xl bg-[#ECF8F3] p-3 text-center">
                      <div className="text-[11px] text-[#3B7D65]">最少转账</div>
                      <div className="text-lg font-extrabold text-[#1E7A5B] mt-0.5">2 笔</div>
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

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={onSignIn}
                  className="text-xs text-[#8E8273] hover:text-[#FF6D38] transition cursor-pointer"
                >
                  登录后即可创建自己的专属圈子、管理成员权限并实时同步 →
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
