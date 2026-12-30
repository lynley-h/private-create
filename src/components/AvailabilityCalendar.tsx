import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Sparkles,
  X,
  Calendar as CalIcon,
  Filter,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AvailabilityDoc,
  EventCategory,
  EventDoc,
  MemberDoc,
  PollVoteDoc,
  RsvpDoc,
} from '../types';
import { CATEGORY_META, WEEKDAY_LABELS } from '../types';
import { addActivityLogToBatch } from '../utils/activityLog';
import {
  doesAvailabilityMatchDate,
  getEventEntriesForDate,
  pad2,
  toDateKey,
  type CalendarEventEntry,
  type CalendarEventVisualStatus,
} from '../utils/icsAndSummary';

interface AvailabilityCalendarProps {
  circleId: string;
  currentUid: string;
  isAdmin: boolean;
  availabilities: AvailabilityDoc[];
  events: EventDoc[];
  rsvps: RsvpDoc[];
  pollVotes: PollVoteDoc[];
  members: MemberDoc[];
  membersById: Record<string, MemberDoc>;
  selectedDateKey: string;
  onSelectDateKey: (dateKey: string) => void;
  focusMonthRequest?: { year: number; month: number; nonce: number } | null;
  onSelectEvent: (eventId: string, occurrenceKey?: string, focusSlotId?: string) => void;
  onCreateEventForDate: (dateKey: string) => void;
  showAddModal: boolean;
  onCloseAddModal: () => void;
  onOpenAddModal: () => void;
}

const DEFAULT_STATUS_KEYS: CalendarEventVisualStatus[] = [
  'locked',
  'planning',
  'recurring',
  'polling',
];

const ALL_CATEGORY_KEYS: EventCategory[] = [
  'newyear',
  'ski',
  'game',
  'dinner',
  'other',
];

const STATUS_OPTIONS: Array<{ key: CalendarEventVisualStatus; label: string }> = [
  { key: 'locked', label: '🔒 已锁定' },
  { key: 'planning', label: '📋 筹备中' },
  { key: 'recurring', label: '🔁 循环局' },
  { key: 'polling', label: '🗳️ 凑时间候选' },
  { key: 'archived', label: '📦 含已归档' },
];

const MY_RSVP_OPTIONS: Array<{
  key: 'all' | 'going' | 'maybe' | 'none';
  label: string;
}> = [
  { key: 'all', label: '全部' },
  { key: 'going', label: '我已参加' },
  { key: 'maybe', label: '我待定' },
  { key: 'none', label: '未报名' },
];

function getStatusStyle(status: CalendarEventVisualStatus): {
  label: string;
  pillClass: string;
  badgeClass: string;
} {
  switch (status) {
    case 'locked':
      return {
        label: '已锁定',
        pillClass: 'bg-[#FF7340] text-white border border-[#EB612E]',
        badgeClass: 'bg-[#FFF0E8] text-[#C8532B] border border-[#F6C8AD]',
      };
    case 'planning':
      return {
        label: '筹备中',
        pillClass: 'bg-[#FEF3C7] text-[#92400E] border border-[#F59E0B]',
        badgeClass: 'bg-[#FEF6E4] text-[#92400E] border border-[#F4D99E]',
      };
    case 'recurring':
      return {
        label: '循环局',
        pillClass: 'bg-[#F2ECFE] text-[#5B21B6] border border-[#A78BFA]',
        badgeClass: 'bg-[#F2ECFE] text-[#6A3EC8] border border-[#D5C3FA]',
      };
    case 'polling':
      return {
        label: '凑时间候选',
        pillClass: 'bg-[#E9F5FE] text-[#1D6FA5] border border-dashed border-[#1D6FA5]',
        badgeClass: 'bg-[#E9F5FE] text-[#1D6FA5] border border-dashed border-[#69B1E4]',
      };
    case 'archived':
    default:
      return {
        label: '已归档',
        pillClass: 'bg-[#EFEAE0] text-[#7D7162] border border-[#DDD4C7]',
        badgeClass: 'bg-[#EFEAE0] text-[#7D7162] border border-[#DDD4C7]',
      };
  }
}

export function AvailabilityCalendar({
  circleId,
  currentUid,
  isAdmin,
  availabilities,
  events,
  rsvps,
  pollVotes,
  members,
  membersById,
  selectedDateKey,
  onSelectDateKey,
  focusMonthRequest,
  onSelectEvent,
  onCreateEventForDate,
  showAddModal,
  onCloseAddModal,
  onOpenAddModal,
}: AvailabilityCalendarProps) {
  const today = useMemo(() => new Date(), []);
  const todayKey = toDateKey(today);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  // Layer & filter state
  const [showAvailLayer, setShowAvailLayer] = useState(true);
  const [showEventsLayer, setShowEventsLayer] = useState(true);
  const [mineOnly, setMineOnly] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Set<CalendarEventVisualStatus>>(
    () => new Set(DEFAULT_STATUS_KEYS)
  );
  const [categoryFilter, setCategoryFilter] = useState<Set<EventCategory>>(
    () => new Set(ALL_CATEGORY_KEYS)
  );
  const [myRsvpFilter, setMyRsvpFilter] = useState<'all' | 'going' | 'maybe' | 'none'>('all');
  const [memberFilter, setMemberFilter] = useState<string>('all');

  // Add availability form state
  const [kind, setKind] = useState<'single' | 'recurring'>('single');
  const [startDate, setStartDate] = useState(selectedDateKey);
  const [endDate, setEndDate] = useState(selectedDateKey);
  const [weekdays, setWeekdays] = useState<number[]>([5, 6]);
  const [timeHint, setTimeHint] = useState('全天有空');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Sync displayed month when parent requests focusing a specific event date
  useEffect(() => {
    if (!focusMonthRequest) return;
    setViewYear(focusMonthRequest.year);
    setViewMonth(focusMonthRequest.month);
  }, [focusMonthRequest]);

  const activeMembers = useMemo(() => members.filter((m) => !m.isRemoved), [members]);

  // Indexed RSVP lookup: `${eventId}__${occurrenceKey}` -> Map<memberId, RsvpDoc>
  const rsvpIndex = useMemo(() => {
    const index = new Map<string, Map<string, RsvpDoc>>();
    for (const r of rsvps) {
      const key = `${r.eventId}__${r.occurrenceKey}`;
      let map = index.get(key);
      if (!map) {
        map = new Map<string, RsvpDoc>();
        index.set(key, map);
      }
      map.set(r.memberId, r);
    }
    return index;
  }, [rsvps]);

  // Indexed poll-vote lookup: `${eventId}__${slotId}` -> Set<memberId>
  const pollVoteIndex = useMemo(() => {
    const index = new Map<string, Set<string>>();
    for (const v of pollVotes) {
      for (const slotId of v.slotIds || []) {
        const key = `${v.eventId}__${slotId}`;
        let set = index.get(key);
        if (!set) {
          set = new Set<string>();
          index.set(key, set);
        }
        set.add(v.memberId);
      }
    }
    return index;
  }, [pollVotes]);

  const isEntryRelatedToMember = (entry: CalendarEventEntry, uid: string): boolean => {
    if (entry.event.creatorId === uid) return true;
    if (entry.slot) {
      return pollVoteIndex.get(`${entry.event.id}__${entry.slot.id}`)?.has(uid) || false;
    }
    const r = rsvpIndex.get(`${entry.event.id}__${entry.occurrenceKey}`)?.get(uid);
    return r?.response === 'going' || r?.response === 'maybe';
  };

  const matchesEventFilters = (entry: CalendarEventEntry): boolean => {
    if (!statusFilter.has(entry.visualStatus)) return false;
    if (!categoryFilter.has(entry.event.category)) return false;
    if (mineOnly && !isEntryRelatedToMember(entry, currentUid)) return false;
    if (memberFilter !== 'all' && !isEntryRelatedToMember(entry, memberFilter)) return false;
    if (myRsvpFilter !== 'all') {
      if (entry.slot) {
        const myVoted =
          pollVoteIndex.get(`${entry.event.id}__${entry.slot.id}`)?.has(currentUid) || false;
        if (myRsvpFilter === 'going' && !myVoted) return false;
        if (myRsvpFilter === 'maybe') return false;
        if (myRsvpFilter === 'none' && myVoted) return false;
      } else {
        const myResp =
          rsvpIndex.get(`${entry.event.id}__${entry.occurrenceKey}`)?.get(currentUid)?.response;
        const normalized = myResp === 'going' ? 'going' : myResp === 'maybe' ? 'maybe' : 'none';
        if (normalized !== myRsvpFilter) return false;
      }
    }
    return true;
  };

  const filterAvailability = (a: AvailabilityDoc): boolean => {
    if (mineOnly && a.memberId !== currentUid) return false;
    if (memberFilter !== 'all' && a.memberId !== memberFilter) return false;
    return true;
  };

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

  const monthData = useMemo(() => {
    const availByDate: Record<string, AvailabilityDoc[]> = {};
    const eventsByDate: Record<string, CalendarEventEntry[]> = {};
    const eventIdsInMonth = new Set<string>();
    let availDaysCount = 0;

    for (const cell of monthCells) {
      if (!cell.dateKey) continue;
      const matchedAvails = availabilities.filter(
        (a) => doesAvailabilityMatchDate(a, cell.dateKey!) && filterAvailability(a)
      );
      availByDate[cell.dateKey] = matchedAvails;
      if (matchedAvails.length > 0) availDaysCount += 1;

      const matchedEvents = getEventEntriesForDate(events, cell.dateKey).filter(
        matchesEventFilters
      );
      eventsByDate[cell.dateKey] = matchedEvents;
      for (const entry of matchedEvents) eventIdsInMonth.add(entry.event.id);
    }

    return { availByDate, eventsByDate, monthEventCount: eventIdsInMonth.size, availDaysCount };
  }, [
    monthCells,
    availabilities,
    events,
    statusFilter,
    categoryFilter,
    mineOnly,
    memberFilter,
    myRsvpFilter,
    rsvpIndex,
    pollVoteIndex,
    currentUid,
  ]);

  const selectedMatches = useMemo(
    () =>
      availabilities.filter(
        (a) => doesAvailabilityMatchDate(a, selectedDateKey) && filterAvailability(a)
      ),
    [availabilities, selectedDateKey, mineOnly, memberFilter, currentUid]
  );

  const selectedEventEntries = useMemo(
    () => getEventEntriesForDate(events, selectedDateKey).filter(matchesEventFilters),
    [
      events,
      selectedDateKey,
      statusFilter,
      categoryFilter,
      mineOnly,
      memberFilter,
      myRsvpFilter,
      rsvpIndex,
      pollVoteIndex,
      currentUid,
    ]
  );

  const selectedFreeCount = useMemo(
    () => new Set(selectedMatches.map((m) => m.memberId)).size,
    [selectedMatches]
  );

  const advancedFilterCount = useMemo(() => {
    let count = 0;
    const statusChanged =
      statusFilter.size !== DEFAULT_STATUS_KEYS.length ||
      DEFAULT_STATUS_KEYS.some((k) => !statusFilter.has(k));
    if (statusChanged) count += 1;
    if (categoryFilter.size !== ALL_CATEGORY_KEYS.length) count += 1;
    if (myRsvpFilter !== 'all') count += 1;
    if (memberFilter !== 'all') count += 1;
    return count;
  }, [statusFilter, categoryFilter, myRsvpFilter, memberFilter]);

  const isAnyFilterActive =
    !showAvailLayer || !showEventsLayer || mineOnly || advancedFilterCount > 0;

  const summaryParts: string[] = [];
  if (showEventsLayer) summaryParts.push(`本月 ${monthData.monthEventCount} 场活动`);
  if (showAvailLayer) summaryParts.push(`${monthData.availDaysCount} 天有空闲`);
  if (summaryParts.length === 0) summaryParts.push('已隐藏全部图层');
  if (memberFilter !== 'all') {
    summaryParts.push(`仅看 ${membersById[memberFilter]?.nickname || '成员'}`);
  } else if (mineOnly) {
    summaryParts.push('仅与我相关');
  }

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

  const jumpToToday = () => {
    setViewYear(today.getFullYear());
    setViewMonth(today.getMonth());
    onSelectDateKey(todayKey);
  };

  const toggleStatusKey = (key: CalendarEventVisualStatus) => {
    setStatusFilter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleCategoryKey = (key: EventCategory) => {
    setCategoryFilter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const resetFilters = () => {
    setShowAvailLayer(true);
    setShowEventsLayer(true);
    setMineOnly(false);
    setStatusFilter(new Set(DEFAULT_STATUS_KEYS));
    setCategoryFilter(new Set(ALL_CATEGORY_KEYS));
    setMyRsvpFilter('all');
    setMemberFilter('all');
  };

  const toggleWeekday = (wd: number) => {
    setWeekdays((prev) =>
      prev.includes(wd) ? prev.filter((x) => x !== wd) : [...prev, wd].sort((a, b) => a - b)
    );
  };

  const handleOpenAdd = () => {
    setStartDate(selectedDateKey);
    setEndDate(selectedDateKey);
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

  const selectedMonthNum = Number(selectedDateKey.slice(5, 7));
  const selectedDayNum = Number(selectedDateKey.slice(8, 10));

  return (
    <div className="space-y-4">
      <div className="scrapbook-card rounded-3xl p-4 sm:p-5 space-y-3.5">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#ECF8F3] text-[#1E7A5B] flex items-center justify-center shrink-0">
              <CalIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-[15px] sm:text-base text-[#2D2A26] leading-tight">
                友局日程日历
              </h2>
              <p className="text-[11px] sm:text-xs text-[#7D7162] mt-0.5 truncate">
                {summaryParts.join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenAdd}
            className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#1E7A5B] text-white text-xs font-medium hover:bg-[#176148] active:scale-[0.98] transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> 发空闲
          </button>
        </div>

        {/* Always-Visible Layer & Quick Filter Row */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setShowAvailLayer((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                showAvailLayer
                  ? 'bg-[#ECF8F3] text-[#1E7A5B] border-[#9ADEC1]'
                  : 'bg-white text-[#8E8273] border-[#E5DDD0] opacity-75'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-[#1E7A5B]" /> 人员空闲
            </button>
            <button
              type="button"
              onClick={() => setShowEventsLayer((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                showEventsLayer
                  ? 'bg-[#FFF0E8] text-[#C8532B] border-[#F6C8AD]'
                  : 'bg-white text-[#8E8273] border-[#E5DDD0] opacity-75'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-[#FF7340]" /> 组局活动
            </button>
            <button
              type="button"
              onClick={() => setMineOnly((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                mineOnly
                  ? 'bg-[#2D2A26] text-white border-[#2D2A26]'
                  : 'bg-white text-[#5C5347] border-[#E5DDD0] hover:bg-[#FAF8F4]'
              }`}
            >
              ⭐ 与我相关
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                showAdvancedFilters || advancedFilterCount > 0
                  ? 'bg-[#2D2A26] text-white border-[#2D2A26]'
                  : 'bg-white text-[#5C5347] border-[#E5DDD0] hover:bg-[#FAF8F4]'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              {advancedFilterCount > 0 ? `筛选 (${advancedFilterCount})` : '筛选'}
            </button>
            {isAnyFilterActive && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-2 py-1.5 rounded-full text-xs font-medium text-[#8E8273] hover:text-[#2D2A26] hover:bg-[#F3EFE8] transition cursor-pointer"
              >
                重置
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Advanced Filter Panel */}
        {showAdvancedFilters && (
          <div className="rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] p-3.5 space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#5C5347]">活动状态（可多选）</span>
                <span className="text-[11px] text-[#8E8273]">默认不含已归档</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STATUS_OPTIONS.map((opt) => {
                  const active = statusFilter.has(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleStatusKey(opt.key)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                        active
                          ? 'bg-[#2D2A26] text-white border-[#2D2A26]'
                          : 'bg-white text-[#6B6155] border-[#E5DDD0] hover:bg-[#F3EFE8]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-[#5C5347] block">活动类别（可多选）</span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_CATEGORY_KEYS.map((key) => {
                  const meta = CATEGORY_META[key];
                  const active = categoryFilter.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleCategoryKey(key)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                        active
                          ? `${meta.bg} ${meta.text} ${meta.border}`
                          : 'bg-white text-[#8E8273] border-[#E5DDD0] opacity-70'
                      }`}
                    >
                      {meta.emoji} {meta.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-[#5C5347] block">我的报名状态</span>
              <div className="flex flex-wrap gap-1.5">
                {MY_RSVP_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setMyRsvpFilter(opt.key)}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                      myRsvpFilter === opt.key
                        ? 'bg-[#FF7340] text-white border-[#FF7340]'
                        : 'bg-white text-[#6B6155] border-[#E5DDD0] hover:bg-[#F3EFE8]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-[#5C5347]">按成员筛选</span>
                <span className="text-[11px] text-[#8E8273]">联动过滤空闲热力与 TA 参与的活动</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setMemberFilter('all')}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                    memberFilter === 'all'
                      ? 'bg-[#1E7A5B] text-white border-[#1E7A5B]'
                      : 'bg-white text-[#6B6155] border-[#E5DDD0] hover:bg-[#F3EFE8]'
                  }`}
                >
                  全部成员
                </button>
                {activeMembers.map((m) => (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => setMemberFilter(m.uid)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition cursor-pointer ${
                      memberFilter === m.uid
                        ? 'bg-[#1E7A5B] text-white border-[#1E7A5B]'
                        : 'bg-white text-[#6B6155] border-[#E5DDD0] hover:bg-[#F3EFE8]'
                    }`}
                  >
                    {m.avatarEmoji} {m.nickname}
                    {m.uid === currentUid ? '(我)' : ''}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Compact Visual Legend Row */}
        <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap text-[11px] text-[#6B6155] bg-[#FAF8F4] border border-[#EFE9DF] rounded-xl px-2.5 py-2">
          <span className="inline-flex items-center gap-1">
            <span className="inline-flex gap-0.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#E5F7EF] border border-[#CBEEDF]" />
              <span className="w-2.5 h-2.5 rounded-xs bg-[#69C8A0]" />
              <span className="w-2.5 h-2.5 rounded-xs bg-[#2FA877]" />
            </span>
            空闲人数
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#FF7340]" /> 已锁定
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#FEF3C7] border border-[#F59E0B]" /> 筹备中
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#F2ECFE] border border-[#A78BFA]" /> 循环局
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#E9F5FE] border border-dashed border-[#1D6FA5]" /> 凑时间候选
          </span>
          {statusFilter.has('archived') && (
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#EFEAE0] border border-[#DDD4C7]" /> 已归档
            </span>
          )}
        </div>

        {/* Month Switcher */}
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="上个月"
            className="p-1.5 rounded-xl hover:bg-[#F3EFE8] text-[#5C5347] cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm text-[#2D2A26]">
              {viewYear} 年 {viewMonth + 1} 月
            </span>
            <button
              type="button"
              onClick={jumpToToday}
              className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFF0E8] text-[#C8532B] border border-[#F6C8AD] hover:bg-[#FFE3D3] transition cursor-pointer"
            >
              今天
            </button>
          </div>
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
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#968A7B]">
          {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>

        {/* Days grid */}
        <div className="grid grid-cols-7 gap-1">
          {monthCells.map((cell, idx) => {
            if (!cell.dateKey) return <div key={`e-${idx}`} className="min-h-[62px] sm:min-h-[72px]" />;

            const dayAvails = monthData.availByDate[cell.dateKey] || [];
            const freeCount = new Set(dayAvails.map((a) => a.memberId)).size;
            const dayEvents = monthData.eventsByDate[cell.dateKey] || [];

            const isSelected = cell.dateKey === selectedDateKey;
            const isToday = cell.dateKey === todayKey;

            let tone = 'bg-[#FAF8F4] text-[#5C5347] border-[#F0EAE0] hover:bg-[#F2EDE4]';
            if (showAvailLayer && freeCount > 0) {
              if (freeCount >= 4) tone = 'bg-[#2FA877] text-white border-[#258B61]';
              else if (freeCount === 3) tone = 'bg-[#69C8A0] text-[#0E432E] border-[#52B58C]';
              else if (freeCount === 2) tone = 'bg-[#BEEBD8] text-[#175940] border-[#9ADEC1]';
              else tone = 'bg-[#E5F7EF] text-[#1E6A4E] border-[#CBEEDF]';
            }

            const visibleEvents = showEventsLayer ? dayEvents.slice(0, 2) : [];
            const overflowCount = showEventsLayer ? Math.max(0, dayEvents.length - 2) : 0;
            const countClass =
              showAvailLayer && freeCount >= 4 ? 'text-white/95' : 'opacity-85';

            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => onSelectDateKey(cell.dateKey!)}
                className={`relative rounded-xl border p-1 min-h-[62px] sm:min-h-[72px] flex flex-col items-stretch justify-start gap-1 text-left transition cursor-pointer ${tone} ${
                  isSelected ? 'ring-2 ring-[#FF7340] ring-offset-1 ring-offset-white z-10' : ''
                }`}
              >
                <div className="w-full flex items-center justify-between gap-0.5">
                  <span
                    className={`text-xs font-bold leading-none px-1 py-0.5 rounded-md ${
                      isToday ? 'bg-[#FF7340] text-white' : ''
                    }`}
                  >
                    {cell.day}
                  </span>
                  {showAvailLayer && freeCount > 0 && (
                    <span className={`text-[10px] font-semibold leading-none ${countClass}`}>
                      {freeCount}空
                    </span>
                  )}
                </div>

                <div className="w-full space-y-0.5">
                  {visibleEvents.map((entry) => {
                    const cat = CATEGORY_META[entry.event.category] || CATEGORY_META.other;
                    const st = getStatusStyle(entry.visualStatus);
                    const key = `${entry.event.id}_${entry.occurrenceKey}_${entry.slot?.id || 'main'}`;
                    return (
                      <span
                        key={key}
                        title={`${entry.event.title} · ${st.label}`}
                        className={`block w-full truncate px-1 py-0.5 rounded-md text-[10px] font-semibold leading-tight text-center ${st.pillClass}`}
                      >
                        {cat.emoji}
                        <span className="hidden sm:inline"> {entry.event.title.slice(0, 3)}</span>
                      </span>
                    );
                  })}
                  {overflowCount > 0 && (
                    <span className="block w-full rounded-md bg-white/90 text-[#5C5347] border border-[#DDD5C7] text-[10px] font-bold leading-tight text-center">
                      +{overflowCount}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected-Day Unified Detail Panel */}
        <div className="mt-4 pt-4 border-t border-dashed border-[#EAE2D6] space-y-3.5">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="text-sm font-bold text-[#2D2A26]">
                  {selectedMonthNum}月{selectedDayNum}日 ·{' '}
                  {selectedDateKey === todayKey
                    ? '今天'
                    : WEEKDAY_LABELS[new Date(`${selectedDateKey}T00:00:00`).getDay()]}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-[#F5F1E9] text-[#5C5347] text-[11px] font-semibold">
                  {selectedEventEntries.length} 场活动 · {selectedFreeCount} 人有空
                </span>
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

          {/* Selected Day Events */}
          {!showEventsLayer ? (
            selectedEventEntries.length > 0 && (
              <button
                type="button"
                onClick={() => setShowEventsLayer(true)}
                className="w-full text-left px-3 py-2 rounded-xl bg-[#FAF8F4] border border-dashed border-[#E5DDD0] text-xs text-[#7D7162] hover:bg-[#F3EFE8] cursor-pointer"
              >
                已隐藏 {selectedEventEntries.length} 场当日活动 · 点击显示「组局活动」图层
              </button>
            )
          ) : (
            selectedEventEntries.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#5C5347]">
                  当日活动（{selectedEventEntries.length}）
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto custom-scroll pr-1">
                  {selectedEventEntries.map((entry) => {
                    const ev = entry.event;
                    const cat = CATEGORY_META[ev.category] || CATEGORY_META.other;
                    const st = getStatusStyle(entry.visualStatus);
                    const key = `${ev.id}_${entry.occurrenceKey}_${entry.slot?.id || 'main'}`;

                    let contextTag: React.ReactNode = null;
                    let timeText = '';
                    let countText = '';
                    let myBadge: React.ReactNode = null;

                    if (entry.slot) {
                      const voters = pollVoteIndex.get(`${ev.id}__${entry.slot.id}`);
                      const voteCount = voters?.size || 0;
                      const myVoted = voters?.has(currentUid) || false;
                      const slotFreeCount = new Set(
                        availabilities
                          .filter((a) => doesAvailabilityMatchDate(a, entry.slot!.date))
                          .map((a) => a.memberId)
                      ).size;
                      contextTag = (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#E9F5FE] text-[#1D6FA5] text-[11px] font-medium">
                          候选日 · {voteCount}票
                        </span>
                      );
                      timeText = `${entry.slot.startTime || '08:00'} - ${entry.slot.endTime || '20:00'}`;
                      countText = `当日 ${slotFreeCount} 人空闲重合`;
                      myBadge = myVoted ? (
                        <span className="px-2 py-0.5 rounded-full bg-[#E9F5FE] text-[#1D6FA5] border border-[#B6DCF8] text-[11px] font-semibold shrink-0">
                          已投此日
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-[#FAF8F4] text-[#7D7162] border border-[#E5DDD0] text-[11px] shrink-0">
                          未投票
                        </span>
                      );
                    } else {
                      if (entry.isMultiDay) {
                        contextTag = (
                          <span className="px-1.5 py-0.5 rounded-md bg-[#FFF0E8] text-[#C8532B] text-[11px] font-medium">
                            跨日第 {entry.dayIndex}/{entry.totalDays} 天
                          </span>
                        );
                      } else if (ev.timeMode === 'recurring') {
                        contextTag = (
                          <span className="px-1.5 py-0.5 rounded-md bg-[#F2ECFE] text-[#6A3EC8] text-[11px] font-medium">
                            当期 {entry.occurrenceKey.slice(5)}
                          </span>
                        );
                      }

                      if (ev.timeMode === 'recurring') {
                        const freqLabel = ev.recurrenceFreq === 'biweekly' ? '每两周' : '每周';
                        timeText = `${freqLabel}${WEEKDAY_LABELS[ev.recurrenceWeekday] ?? '周五'} ${ev.recurrenceTime || '20:00'}`;
                      } else if (ev.startAt) {
                        timeText = `${ev.startAt.slice(11, 16) || '全天'} 起`;
                      } else {
                        timeText = '时间已定';
                      }

                      const occRsvps = Array.from(
                        rsvpIndex.get(`${ev.id}__${entry.occurrenceKey}`)?.values() || []
                      );
                      const goingCount = occRsvps
                        .filter((r) => r.response === 'going')
                        .reduce((sum, r) => sum + 1 + (r.plusOnes || 0), 0);
                      const maybeCount = occRsvps.filter((r) => r.response === 'maybe').length;
                      countText = `${goingCount}人参加${maybeCount > 0 ? ` · ${maybeCount}待定` : ''}`;

                      const myResp = rsvpIndex
                        .get(`${ev.id}__${entry.occurrenceKey}`)
                        ?.get(currentUid)?.response;
                      if (myResp === 'going') {
                        myBadge = (
                          <span className="px-2 py-0.5 rounded-full bg-[#ECF8F3] text-[#1E7A5B] border border-[#B8E3D3] text-[11px] font-semibold shrink-0">
                            我已报
                          </span>
                        );
                      } else if (myResp === 'maybe') {
                        myBadge = (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF6E4] text-[#A66717] border border-[#F4D99E] text-[11px] font-semibold shrink-0">
                            我待定
                          </span>
                        );
                      } else {
                        myBadge = (
                          <span className="px-2 py-0.5 rounded-full bg-[#FAF8F4] text-[#7D7162] border border-[#E5DDD0] text-[11px] shrink-0">
                            未报名
                          </span>
                        );
                      }
                    }

                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onSelectEvent(ev.id, entry.occurrenceKey, entry.slot?.id)}
                        className="w-full text-left rounded-2xl bg-white border border-[#EDE6DA] hover:border-[#FF7340]/60 hover:shadow-xs p-3 transition cursor-pointer space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-sm shrink-0">{cat.emoji}</span>
                            <span className="font-bold text-sm text-[#2D2A26] truncate">
                              {ev.title}
                            </span>
                          </div>
                          {myBadge}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${st.badgeClass}`}
                          >
                            {st.label}
                          </span>
                          {contextTag}
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs text-[#6B6155]">
                          <span className="truncate">
                            🕒 {timeText}
                            {ev.location ? ` · ${ev.location}` : ''}
                          </span>
                          <span className="shrink-0 font-medium text-[#3F3A33]">{countText}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {/* Selected Day Availabilities */}
          {!showAvailLayer ? (
            selectedFreeCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAvailLayer(true)}
                className="w-full text-left px-3 py-2 rounded-xl bg-[#FAF8F4] border border-dashed border-[#E5DDD0] text-xs text-[#7D7162] hover:bg-[#F3EFE8] cursor-pointer"
              >
                已隐藏 {selectedFreeCount} 人当日空闲 · 点击显示「人员空闲」图层
              </button>
            )
          ) : (
            selectedMatches.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold text-[#5C5347]">
                  当日有空成员（{selectedFreeCount} 人）
                </div>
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
                                {a.memberId === currentUid ? '（我）' : ''}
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
              </div>
            )
          )}

          {/* Unified empty state */}
          {(!showEventsLayer || selectedEventEntries.length === 0) &&
            (!showAvailLayer || selectedMatches.length === 0) &&
            !(
              (!showEventsLayer && selectedEventEntries.length > 0) ||
              (!showAvailLayer && selectedFreeCount > 0)
            ) && (
              <div className="rounded-2xl bg-[#FAF8F4] border border-[#EFE9DF] px-4 py-4 text-center space-y-2.5">
                <div className="text-xs text-[#8E8273]">
                  {isAnyFilterActive
                    ? '当前筛选条件下，这天没有匹配的活动或空闲记录。'
                    : '这天暂时还没有活动或朋友标记空闲，点下面先占个位吧～'}
                </div>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {isAnyFilterActive ? (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="px-3 py-1.5 rounded-full bg-white border border-[#E5DDD0] text-xs font-semibold text-[#2D2A26] cursor-pointer"
                    >
                      重置筛选
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenAdd}
                      className="px-3 py-1.5 rounded-full bg-[#1E7A5B] text-white text-xs font-semibold cursor-pointer"
                    >
                      + 标记我有空
                    </button>
                  )}
                </div>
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
                {submitting ? '发布中...' : '发布到日程日历'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
