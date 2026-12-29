import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Trash2, Sparkles, X, Calendar as CalIcon } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { AvailabilityDoc, MemberDoc } from '../types';
import { WEEKDAY_LABELS } from '../types';
import { addActivityLogToBatch } from '../utils/activityLog';
import { doesAvailabilityMatchDate, pad2, toDateKey } from '../utils/icsAndSummary';

interface AvailabilityCalendarProps {
  circleId: string;
  currentUid: string;
  isAdmin: boolean;
  availabilities: AvailabilityDoc[];
  membersById: Record<string, MemberDoc>;
  onCreateEventForDate: (dateKey: string) => void;
  showAddModal: boolean;
  onCloseAddModal: () => void;
  onOpenAddModal: () => void;
}

export function AvailabilityCalendar({
  circleId,
  currentUid,
  isAdmin,
  availabilities,
  membersById,
  onCreateEventForDate,
  showAddModal,
  onCloseAddModal,
  onOpenAddModal,
}: AvailabilityCalendarProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = toDateKey(today);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);

  // Add availability form state
  const [kind, setKind] = useState<'single' | 'recurring'>('single');
  const [startDate, setStartDate] = useState(selectedDateKey);
  const [endDate, setEndDate] = useState(selectedDateKey);
  const [weekdays, setWeekdays] = useState<number[]>([5, 6]);
  const [timeHint, setTimeHint] = useState('全天有空');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const monthCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{ dateKey: string | null; day: number }> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push({ dateKey: null, day: 0 });
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({
        dateKey: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(d)}`,
        day: d,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const dateMatches = useMemo(() => {
    const map: Record<string, AvailabilityDoc[]> = {};
    for (const cell of monthCells) {
      if (!cell.dateKey) continue;
      map[cell.dateKey] = availabilities.filter((a) => doesAvailabilityMatchDate(a, cell.dateKey!));
    }
    return map;
  }, [monthCells, availabilities]);

  const uniqueMemberCountByDate = (dateKey: string) => {
    const docs = dateMatches[dateKey] || [];
    return new Set(docs.map((d) => d.memberId)).size;
  };

  const selectedMatches = useMemo(
    () => availabilities.filter((a) => doesAvailabilityMatchDate(a, selectedDateKey)),
    [availabilities, selectedDateKey]
  );

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const toggleWeekday = (wd: number) => {
    setWeekdays((prev) =>
      prev.includes(wd) ? prev.filter((x) => x !== wd) : [...prev, wd].sort((a, b) => a - b)
    );
  };

  const handleOpenAdd = () => {
    setStartDate(selectedDateKey);
    setEndDate(kind === 'single' ? selectedDateKey : selectedDateKey);
    onOpenAddModal();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const sDate = startDate || todayKey;
    const eDate = endDate >= sDate ? endDate : sDate;
    if (kind === 'recurring' && weekdays.length === 0) return;

    setSubmitting(true);
    const colPath = `circles/${circleId}/availabilities`;
    try {
      const batch = writeBatch(db);
      const newAvailRef = doc(collection(db, colPath));
      batch.set(newAvailRef, {
        circleId,
        memberId: currentUid,
        kind,
        startDate: sDate,
        endDate: eDate,
        weekdays: kind === 'recurring' ? weekdays : [],
        timeHint: timeHint.trim().slice(0, 40),
        note: note.trim().slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'availability_added',
        summary:
          kind === 'single'
            ? eDate === sDate
              ? `发布了 ${sDate} 的休假/空闲`
              : `发布了 ${sDate}~${eDate} 的休假/空闲`
            : `发布了 ${sDate}~${eDate} 的周期空闲`,
        eventId: '',
        targetId: newAvailRef.id,
        deterministicId: `availability_added_${newAvailRef.id}`,
      });
      await batch.commit();
      setNote('');
      onCloseAddModal();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, colPath);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (avail: AvailabilityDoc) => {
    const path = `circles/${circleId}/availabilities/${avail.id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="space-y-4">
      <div className="scrapbook-card rounded-3xl p-4 sm:p-5">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#ECF8F3] text-[#1E7A5B] flex items-center justify-center">
              <CalIcon className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-bold text-[15px] text-[#2D2A26] leading-tight">休假重合日历</h2>
              <p className="text-[11px] text-[#8E8273]">绿色越深，说明当天有空的人越多</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#1E7A5B] text-white text-xs font-medium hover:bg-[#176148] active:scale-[0.98] transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> 发空闲
          </button>
        </div>

        {/* Month Switcher */}
        <div className="flex items-center justify-between mb-3 px-1">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="上个月"
            className="p-1.5 rounded-xl hover:bg-[#F3EFE8] text-[#5C5347] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="font-bold text-sm text-[#2D2A26]">
            {viewYear} 年 {viewMonth + 1} 月
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="下个月"
            className="p-1.5 rounded-xl hover:bg-[#F3EFE8] text-[#5C5347] cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Weekday header */}
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#968A7B] mb-1.5">
          {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
            <div key={d} className="py-1">{d}</div>
          ))}
        </div>

        {/* Days grid */}
        <div className="grid grid-cols-7 gap-1">
          {monthCells.map((cell, idx) => {
            if (!cell.dateKey) return <div key={`e-${idx}`} />;
            const count = uniqueMemberCountByDate(cell.dateKey);
            const isSelected = cell.dateKey === selectedDateKey;
            const isToday = cell.dateKey === todayKey;

            let tone = 'bg-[#FAF8F4] text-[#5C5347] border-[#F0EAE0] hover:bg-[#F2EDE4]';
            if (count >= 4) tone = 'bg-[#2FA877] text-white border-[#258B61] font-bold';
            else if (count === 3) tone = 'bg-[#69C8A0] text-[#0E432E] border-[#52B58C] font-bold';
            else if (count === 2) tone = 'bg-[#BEEBD8] text-[#175940] border-[#9ADEC1] font-semibold';
            else if (count === 1) tone = 'bg-[#E5F7EF] text-[#1E6A4E] border-[#CBEEDF] font-medium';

            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => setSelectedDateKey(cell.dateKey!)}
                className={`relative rounded-xl border min-h-[46px] sm:min-h-[48px] flex flex-col items-center justify-center transition cursor-pointer ${tone} ${
                  isSelected ? 'ring-2 ring-[#FF7340] ring-offset-1' : ''
                }`}
              >
                <span className="text-xs leading-none">{cell.day}</span>
                {count > 0 ? (
                  <span className="text-[9px] mt-1 leading-none opacity-90">{count}人空</span>
                ) : (
                  <span className="text-[9px] mt-1 leading-none opacity-0">.</span>
                )}
                {isToday && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#FF7340]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Selected Day Drawer */}
        <div className="mt-4 pt-4 border-t border-dashed border-[#EAE2D6] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold text-[#2D2A26]">
                {selectedDateKey.slice(5)} · 当日有空（{new Set(selectedMatches.map((m) => m.memberId)).size} 人）
              </div>
              <div className="text-[11px] text-[#8E8273]">
                {selectedDateKey === todayKey ? '今天' : WEEKDAY_LABELS[new Date(`${selectedDateKey}T00:00:00`).getDay()]}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onCreateEventForDate(selectedDateKey)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFF0E8] border border-[#F6C8AD] text-[#C8532B] text-xs font-semibold hover:bg-[#FFE3D3] transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" /> 这天发起组局
            </button>
          </div>

          {selectedMatches.length === 0 ? (
            <div className="rounded-2xl bg-[#FAF8F4] border border-[#EFE9DF] px-4 py-4 text-center text-xs text-[#8E8273]">
              这天还没有朋友标记休假或空闲，点击右上角「发空闲」先占个位吧～
            </div>
          ) : (
            <div className="space-y-2 max-h-56 overflow-y-auto custom-scroll pr-1">
              {selectedMatches.map((a) => {
                const member = membersById[a.memberId];
                const canDelete = a.memberId === currentUid || isAdmin;
                return (
                  <div
                    key={a.id}
                    className="flex items-start justify-between gap-2.5 rounded-2xl bg-[#FAF8F4] border border-[#EFE9DF] px-3 py-2.5"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full flex items-center justify-center text-sm shrink-0 text-white"
                        style={{ backgroundColor: member?.avatarColor || '#4DB6AC' }}
                      >
                        {member?.avatarEmoji || '🙂'}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-[#2D2A26]">
                            {member?.nickname || '朋友'}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md bg-[#E5F7EF] text-[#1E7A5B] text-[10px] font-medium">
                            {a.timeHint || '有空'}
                          </span>
                          {a.kind === 'recurring' && (
                            <span className="px-1.5 py-0.5 rounded-md bg-[#F2ECFE] text-[#6A3EC8] text-[10px]">
                              循环
                            </span>
                          )}
                        </div>
                        {a.note && (
                          <p className="text-[11px] text-[#6B6155] mt-0.5 break-words">{a.note}</p>
                        )}
                      </div>
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(a)}
                        aria-label="删除该条空闲状态"
                        className="p-1 text-[#A69A8B] hover:text-[#D14343] rounded-lg cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Add Availability Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#EFE9DF] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base text-[#2D2A26]">发布我的休假 / 空闲</h3>
              <button
                type="button"
                onClick={onCloseAddModal}
                className="p-1.5 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-2 bg-[#F5F1E9] p-1 rounded-2xl">
                <button
                  type="button"
                  onClick={() => setKind('single')}
                  className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    kind === 'single' ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#847869]'
                  }`}
                >
                  单次区间（如请年假）
                </button>
                <button
                  type="button"
                  onClick={() => setKind('recurring')}
                  className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    kind === 'recurring' ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#847869]'
                  }`}
                >
                  周期重复（如每周五）
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-[#6B6155]">开始日期</span>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      if (endDate < e.target.value) setEndDate(e.target.value);
                    }}
                    className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E7A5B]/30"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#6B6155]">结束日期</span>
                  <input
                    type="date"
                    required
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E7A5B]/30"
                  />
                </label>
              </div>

              {kind === 'recurring' && (
                <div>
                  <span className="text-xs font-medium text-[#6B6155]">每周哪些天有空</span>
                  <div className="grid grid-cols-7 gap-1.5 mt-1.5">
                    {WEEKDAY_LABELS.map((label, idx) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => toggleWeekday(idx)}
                        className={`py-2 rounded-xl text-xs font-medium border transition cursor-pointer ${
                          weekdays.includes(idx)
                            ? 'bg-[#1E7A5B] border-[#1E7A5B] text-white'
                            : 'bg-[#FAF8F4] border-[#E5DDD0] text-[#5C5347]'
                        }`}
                      >
                        {label.replace('周', '')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">时段提示</span>
                <input
                  type="text"
                  maxLength={40}
                  value={timeHint}
                  onChange={(e) => setTimeHint(e.target.value)}
                  placeholder="例如：全天有空 / 20:00 后 / 下午出发"
                  className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E7A5B]/30"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-[#6B6155]">轻量备注（选填）</span>
                <textarea
                  rows={2}
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如：可顺路开车接人、想去滑雪或桌游"
                  className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1E7A5B]/30"
                />
              </label>

              <button
                type="submit"
                disabled={submitting || (kind === 'recurring' && weekdays.length === 0)}
                className="w-full py-2.5 rounded-2xl bg-[#1E7A5B] text-white text-sm font-semibold hover:bg-[#176148] disabled:opacity-50 transition cursor-pointer"
              >
                {submitting ? '发布中...' : '发布到休假日历'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
