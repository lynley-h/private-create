import type {
  AvailabilityDoc,
  CandidateSlot,
  CarpoolDoc,
  ChecklistItemDoc,
  EventDoc,
  ExpenseDoc,
  MemberDoc,
  RsvpDoc,
} from '../types';
import { WEEKDAY_LABELS } from '../types';
import { computeAaSettlement, formatYuan } from './aaSettlement';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseDateKey(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '待定';
  const d = parseDateKey(dateStr.slice(0, 10));
  return `${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAY_LABELS[d.getDay()]})`;
}

export function formatEventTimeSummary(event: EventDoc, occurrenceKey?: string): string {
  if (event.timeMode === 'polling' && !event.selectedSlotId) {
    return `时间待定 · ${event.candidateSlots.length} 个候选日期投票中`;
  }
  if (event.timeMode === 'recurring') {
    const freqLabel = event.recurrenceFreq === 'biweekly' ? '每两周' : '每周';
    const base = `${freqLabel}${WEEKDAY_LABELS[event.recurrenceWeekday] ?? '周五'} ${event.recurrenceTime || '20:00'}`;
    if (occurrenceKey && occurrenceKey !== 'once') {
      return `${formatShortDate(occurrenceKey)} ${event.recurrenceTime || '20:00'}（${base}）`;
    }
    return base;
  }
  if (event.startAt) {
    const startPart = event.startAt.slice(0, 10);
    const startTime = event.startAt.slice(11, 16) || '';
    const endPart = event.endAt ? event.endAt.slice(0, 10) : '';
    const endTime = event.endAt ? event.endAt.slice(11, 16) : '';
    if (endPart && endPart !== startPart) {
      return `${formatShortDate(startPart)} ${startTime} ~ ${formatShortDate(endPart)} ${endTime}`;
    }
    return `${formatShortDate(startPart)} ${startTime}${endTime ? ` - ${endTime}` : ''}`;
  }
  return '时间待定';
}

export function getUpcomingOccurrences(event: EventDoc, count = 4): string[] {
  if (event.timeMode !== 'recurring') return ['once'];
  const base = event.startAt ? parseDateKey(event.startAt.slice(0, 10)) : new Date();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let cursor = new Date(base.getTime());
  cursor.setHours(0, 0, 0, 0);

  const stepDays = event.recurrenceFreq === 'biweekly' ? 14 : 7;
  // Advance cursor to the next occurrence on or after today
  while (cursor.getTime() < today.getTime()) {
    cursor.setDate(cursor.getDate() + stepDays);
  }
  // Align weekday for weekly
  if (event.recurrenceFreq === 'weekly') {
    const diff = (event.recurrenceWeekday - cursor.getDay() + 7) % 7;
    cursor.setDate(cursor.getDate() + diff);
  }

  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(toDateKey(cursor));
    cursor = new Date(cursor.getTime());
    cursor.setDate(cursor.getDate() + stepDays);
  }
  return out;
}

export function doesAvailabilityMatchDate(avail: AvailabilityDoc, dateKey: string): boolean {
  if (dateKey < avail.startDate || dateKey > avail.endDate) return false;
  if (avail.kind === 'single') return true;
  const weekday = parseDateKey(dateKey).getDay();
  return Array.isArray(avail.weekdays) && avail.weekdays.includes(weekday);
}

export type CalendarEventVisualStatus =
  | 'locked'
  | 'planning'
  | 'recurring'
  | 'polling'
  | 'archived';

export interface CalendarEventEntry {
  event: EventDoc;
  visualStatus: CalendarEventVisualStatus;
  occurrenceKey: string; // 'once' for single/polling, 'YYYY-MM-DD' for recurring
  slot: CandidateSlot | null; // non-null only for undecided polling candidate slots
  dateKey: string;
  isMultiDay: boolean;
  dayIndex: number;
  totalDays: number;
}

const CALENDAR_STATUS_PRIORITY: Record<CalendarEventVisualStatus, number> = {
  locked: 1,
  planning: 2,
  recurring: 3,
  polling: 4,
  archived: 5,
};

export function getEventVisualStatus(event: EventDoc): CalendarEventVisualStatus {
  if (event.status === 'archived') return 'archived';
  if (event.timeMode === 'polling' && !event.selectedSlotId) return 'polling';
  if (event.isLocked) return 'locked';
  if (event.timeMode === 'recurring') return 'recurring';
  return 'planning';
}

export function doesRecurringMatchDate(event: EventDoc, dateKey: string): boolean {
  if (event.timeMode !== 'recurring') return false;
  const rawBase = event.startAt
    ? parseDateKey(event.startAt.slice(0, 10))
    : event.createdAt?.toDate
    ? event.createdAt.toDate()
    : new Date();
  const base = new Date(rawBase.getFullYear(), rawBase.getMonth(), rawBase.getDate());
  const weekday = event.recurrenceWeekday;
  const alignDiff = (weekday - base.getDay() + 7) % 7;
  const anchor = new Date(base.getTime());
  anchor.setDate(anchor.getDate() + alignDiff);

  const target = parseDateKey(dateKey);
  if (target.getDay() !== weekday) return false;
  const diffDays = Math.round((target.getTime() - anchor.getTime()) / 86400000);
  if (diffDays < 0) return false;
  if (event.recurrenceFreq === 'biweekly') return diffDays % 14 === 0;
  return true;
}

export function getEventEntriesForDate(events: EventDoc[], dateKey: string): CalendarEventEntry[] {
  const entries: CalendarEventEntry[] = [];

  for (const event of events) {
    const visualStatus = getEventVisualStatus(event);

    if (event.timeMode === 'polling' && !event.selectedSlotId) {
      for (const slot of event.candidateSlots || []) {
        if (slot.date === dateKey) {
          entries.push({
            event,
            visualStatus,
            occurrenceKey: 'once',
            slot,
            dateKey,
            isMultiDay: false,
            dayIndex: 1,
            totalDays: 1,
          });
        }
      }
      continue;
    }

    if (event.timeMode === 'recurring') {
      if (doesRecurringMatchDate(event, dateKey)) {
        entries.push({
          event,
          visualStatus,
          occurrenceKey: dateKey,
          slot: null,
          dateKey,
          isMultiDay: false,
          dayIndex: 1,
          totalDays: 1,
        });
      }
      continue;
    }

    let sDate = '';
    let eDate = '';
    if (event.startAt) {
      sDate = event.startAt.slice(0, 10);
      eDate = event.endAt ? event.endAt.slice(0, 10) : sDate;
      if (eDate < sDate) eDate = sDate;
    } else if (event.selectedSlotId) {
      const winner = (event.candidateSlots || []).find((s) => s.id === event.selectedSlotId);
      sDate = winner?.date || '';
      eDate = sDate;
    }

    if (sDate && dateKey >= sDate && dateKey <= eDate) {
      const startMs = parseDateKey(sDate).getTime();
      const endMs = parseDateKey(eDate).getTime();
      const targetMs = parseDateKey(dateKey).getTime();
      const totalDays = Math.round((endMs - startMs) / 86400000) + 1;
      const dayIndex = Math.round((targetMs - startMs) / 86400000) + 1;
      entries.push({
        event,
        visualStatus,
        occurrenceKey: 'once',
        slot: null,
        dateKey,
        isMultiDay: totalDays > 1,
        dayIndex,
        totalDays,
      });
    }
  }

  entries.sort((a, b) => {
    const pDiff = CALENDAR_STATUS_PRIORITY[a.visualStatus] - CALENDAR_STATUS_PRIORITY[b.visualStatus];
    if (pDiff !== 0) return pDiff;
    if (a.event.isPinned !== b.event.isPinned) return a.event.isPinned ? -1 : 1;
    return (b.event.updatedAt?.toMillis?.() || 0) - (a.event.updatedAt?.toMillis?.() || 0);
  });

  return entries;
}

export function getEventPrimaryDateKey(event: EventDoc): string | null {
  if (event.timeMode === 'polling' && !event.selectedSlotId) {
    const dates = (event.candidateSlots || [])
      .map((s) => s.date)
      .filter(Boolean)
      .sort();
    if (dates.length === 0) return null;
    const todayKey = toDateKey(new Date());
    return dates.find((d) => d >= todayKey) || dates[0];
  }
  if (event.timeMode === 'recurring') {
    return getUpcomingOccurrences(event, 1)[0] || null;
  }
  if (event.startAt) {
    return event.startAt.slice(0, 10);
  }
  if (event.selectedSlotId) {
    const winner = (event.candidateSlots || []).find((s) => s.id === event.selectedSlotId);
    return winner?.date || null;
  }
  return null;
}

function escapeIcsText(val: string): string {
  return (val || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function toIcsLocalTimestamp(dateStr: string, timeStr: string): string {
  const cleanDate = dateStr.replace(/-/g, '');
  const cleanTime = (timeStr || '18:00').replace(/:/g, '').slice(0, 4).padEnd(4, '0');
  return `${cleanDate}T${cleanTime}00`;
}

function addMinutesToLocalDate(dateStr: string, timeStr: string, mins: number): { date: string; time: string } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '18:00').split(':').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0);
  dt.setMinutes(dt.getMinutes() + mins);
  return {
    date: toDateKey(dt),
    time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`,
  };
}

export function buildIcsContent(event: EventDoc, shareUrl: string): string | null {
  let startDate = '';
  let startTime = '18:00';
  let endDate = '';
  let endTime = '21:00';

  if (event.timeMode === 'polling' && event.selectedSlotId) {
    const slot = event.candidateSlots.find((s) => s.id === event.selectedSlotId);
    if (!slot) return null;
    startDate = slot.date;
    startTime = slot.startTime || '10:00';
    endDate = slot.date;
    endTime = slot.endTime || '20:00';
  } else if (event.timeMode === 'recurring') {
    const firstKey = getUpcomingOccurrences(event, 1)[0];
    startDate = firstKey;
    startTime = event.recurrenceTime || '20:00';
    const end = addMinutesToLocalDate(startDate, startTime, event.recurrenceDurationMins || 180);
    endDate = end.date;
    endTime = end.time;
  } else if (event.startAt) {
    startDate = event.startAt.slice(0, 10);
    startTime = event.startAt.slice(11, 16) || '18:00';
    if (event.endAt) {
      endDate = event.endAt.slice(0, 10);
      endTime = event.endAt.slice(11, 16) || '21:00';
    } else {
      const end = addMinutesToLocalDate(startDate, startTime, 180);
      endDate = end.date;
      endTime = end.time;
    }
  } else {
    return null;
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GatherBoard//LilyYouju//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}@gatherboard`,
    `DTSTAMP:${toIcsLocalTimestamp(toDateKey(new Date()), '00:00')}Z`,
    `DTSTART:${toIcsLocalTimestamp(startDate, startTime)}`,
    `DTEND:${toIcsLocalTimestamp(endDate, endTime)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
  ];

  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  const desc = [event.description, `活动链接：${shareUrl}`].filter(Boolean).join('\n');
  lines.push(`DESCRIPTION:${escapeIcsText(desc)}`);

  if (event.timeMode === 'recurring' && event.recurrenceFreq !== 'none') {
    const interval = event.recurrenceFreq === 'biweekly' ? ';INTERVAL=2' : '';
    const bydayMap = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    lines.push(`RRULE:FREQ=WEEKLY${interval};BYDAY=${bydayMap[event.recurrenceWeekday] ?? 'FR'}`);
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadIcsFile(event: EventDoc, shareUrl: string): boolean {
  const content = buildIcsContent(event, shareUrl);
  if (!content) return false;
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${event.title.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]/g, '_') || 'event'}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

function getMemberName(membersById: Record<string, MemberDoc>, uid: string): string {
  return membersById[uid]?.nickname || '朋友';
}

function formatRsvpLine(r: RsvpDoc, membersById: Record<string, MemberDoc>): string {
  const base = getMemberName(membersById, r.memberId);
  const plus = r.plusOnes > 0 ? `(+${r.plusOnes})` : '';
  const tags: string[] = [];
  if (r.arrivalMode === 'late' || r.arrivalMode === 'both') {
    tags.push(r.lateTime ? `约${r.lateTime}到` : '晚到');
  }
  if (r.arrivalMode === 'early_leave' || r.arrivalMode === 'both') {
    tags.push(r.leaveTime ? `约${r.leaveTime}走` : '早走');
  }
  const tagText = tags.length ? `（${tags.join(' / ')}）` : '';
  return `${base}${plus}${tagText}`;
}

export interface ResolvedEventModules {
  carpoolEnabled: boolean;
  checklistEnabled: boolean;
  aaEnabled: boolean;
}

export function resolveEventModules(
  event: Pick<EventDoc, 'carpoolEnabled' | 'checklistEnabled' | 'aaEnabled'>,
  counts: { carpoolsCount: number; checklistCount: number; expensesCount?: number }
): ResolvedEventModules {
  return {
    carpoolEnabled: event.carpoolEnabled ?? counts.carpoolsCount > 0,
    checklistEnabled: event.checklistEnabled ?? counts.checklistCount > 0,
    aaEnabled: Boolean(event.aaEnabled || (counts.expensesCount ?? 0) > 0),
  };
}

export function formatCreatorTimestamp(
  ts?: { toDate?: () => Date } | null,
  includeYear = false
): string {
  const dt = ts?.toDate?.();
  if (!dt || Number.isNaN(dt.getTime())) return '';
  const nowYear = new Date().getFullYear();
  const timePart = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  if (includeYear || dt.getFullYear() !== nowYear) {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())} ${timePart}`;
  }
  return `${dt.getMonth() + 1}月${dt.getDate()}日 ${timePart}`;
}

export function getEditAckKey(uid: string, circleId: string, eventId: string): string {
  return `gatherboard_edit_ack_${uid}_${circleId}_${eventId}`;
}

export function readAckedEditMillis(uid: string, circleId: string, eventId: string): number {
  if (!uid || !circleId || !eventId) return 0;
  try {
    const raw = window.localStorage.getItem(getEditAckKey(uid, circleId, eventId));
    const num = Number(raw || '0');
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

export function writeAckedEditMillis(
  uid: string,
  circleId: string,
  eventId: string,
  millis: number
): void {
  if (!uid || !circleId || !eventId || !Number.isFinite(millis) || millis <= 0) return;
  try {
    window.localStorage.setItem(getEditAckKey(uid, circleId, eventId), String(Math.floor(millis)));
  } catch {
    // Ignore storage quota/privacy mode failures gracefully
  }
}

export function hasUnseenEventEdit(
  event: Pick<EventDoc, 'lastEditedAt' | 'lastEditedBy'>,
  currentUid: string,
  myRsvpUpdatedMillis: number,
  ackedMillis: number
): boolean {
  const editMs = event.lastEditedAt?.toMillis?.() || 0;
  if (!editMs || !event.lastEditedBy || event.lastEditedBy === currentUid) return false;
  return editMs > Math.max(ackedMillis, myRsvpUpdatedMillis);
}

export function buildWechatSummary(params: {
  mode: 'full' | 'ping' | 'aa';
  event: EventDoc;
  occurrenceKey: string;
  membersById: Record<string, MemberDoc>;
  rsvps: RsvpDoc[];
  carpools: CarpoolDoc[];
  checklist: ChecklistItemDoc[];
  expenses: ExpenseDoc[];
  shareUrl: string;
}): string {
  const { mode, event, occurrenceKey, membersById, rsvps, carpools, checklist, expenses, shareUrl } = params;
  const timeText = formatEventTimeSummary(event, occurrenceKey);
  const lockText = event.isLocked ? '（已锁定时间）' : '';
  const modules = resolveEventModules(event, {
    carpoolsCount: carpools.length,
    checklistCount: checklist.length,
    expensesCount: expenses.length,
  });

  const going = rsvps.filter((r) => r.response === 'going');
  const maybe = rsvps.filter((r) => r.response === 'maybe');
  const goingCount = going.reduce((sum, r) => sum + 1 + (r.plusOnes || 0), 0);

  if (mode === 'aa') {
    const settlement = computeAaSettlement(expenses);
    const lines = [
      `【${event.title}】AA 账单结算清单${event.aaLocked ? '（已锁定）' : ''}`,
      `时间：${timeText}`,
      `总支出：${formatYuan(settlement.totalCents)}（共 ${expenses.length} 笔）`,
      '',
      '支出明细：',
      ...expenses.map((e) => `- ${e.title}：${formatYuan(e.amountCents)}（${getMemberName(membersById, e.payerMemberId)}垫付）`),
      '',
      '建议转账方案（最少转账次数）：',
      ...(settlement.transfers.length > 0
        ? settlement.transfers.map(
            (t) =>
              `- ${getMemberName(membersById, t.fromMemberId)} → ${getMemberName(membersById, t.toMemberId)}：${formatYuan(t.amountCents)}`
          )
        : ['- 当前收支已结清，无需转账']),
      '',
      `查看与确认结清：${shareUrl}`,
    ];
    return lines.join('\n');
  }

  if (mode === 'ping') {
    const unclaimed = modules.checklistEnabled ? checklist.filter((c) => !c.ownerMemberId) : [];
    const openOffers = modules.carpoolEnabled ? carpools.filter((c) => c.type === 'offer') : [];
    const lines = [
      `📣 大家看过来！【${event.title}】${lockText}`,
      `时间：${timeText}`,
      event.location ? `地点：${event.location}` : '',
      `目前 ${goingCount} 人参加 / ${maybe.length} 人待定` +
        (unclaimed.length > 0 ? `，还有 ${unclaimed.length} 项物资待认领` : '') +
        (openOffers.length > 0 ? `，有 ${openOffers.length} 辆顺路车` : ''),
      `点这里快速报名${modules.carpoolEnabled ? '/占座' : ''}${modules.checklistEnabled ? '/认领' : ''}：${shareUrl}`,
    ].filter(Boolean);
    return lines.join('\n');
  }

  const fullList = going.filter((r) => r.arrivalMode === 'full');
  const lateOrEarly = going.filter((r) => r.arrivalMode !== 'full');
  const unclaimed = checklist.filter((c) => !c.ownerMemberId);
  const claimed = checklist.filter((c) => c.ownerMemberId);

  const carpoolLines = carpools.map((c) => {
    const driver = getMemberName(membersById, c.driverId);
    if (c.type === 'offer') {
      const used = c.passengers.reduce((s, p) => s + (p.seats || 1), 0);
      const left = Math.max(0, c.totalSeats - used);
      return `- ${driver}的车（${c.departTime || '出发时间待定'} · ${c.routeInfo}）：余 ${left}/${c.totalSeats} 位`;
    }
    const helper = c.passengers[0] ? `已由 ${getMemberName(membersById, c.passengers[0].memberId)} 认领` : '等待车主认领';
    return `- 求捎带：${driver}（${c.routeInfo}，${helper}）`;
  });

  const actionHints = [
    '报名',
    modules.carpoolEnabled ? '占车位' : '',
    modules.checklistEnabled ? '认领物资' : '',
  ].filter(Boolean);

  const lines = [
    `【${event.title}】进度同步${lockText}`,
    `发起人：${getMemberName(membersById, event.creatorId)}`,
    `时间：${timeText}`,
    `地点：${event.location || '待定'}`,
    '',
    `报名统计（共 ${goingCount} 人参加，${maybe.length} 人待定）：`,
    fullList.length > 0 ? `- 全程：${fullList.map((r) => formatRsvpLine(r, membersById)).join('、')}` : '',
    lateOrEarly.length > 0 ? `- 错峰：${lateOrEarly.map((r) => formatRsvpLine(r, membersById)).join('、')}` : '',
    maybe.length > 0 ? `- 待定：${maybe.map((r) => formatRsvpLine(r, membersById)).join('、')}` : '',
    going.length === 0 && maybe.length === 0 ? '- 还没有人报名，快来抢沙发' : '',
  ];

  if (modules.carpoolEnabled) {
    lines.push(
      '',
      '顺路拼车：',
      ...(carpoolLines.length > 0 ? carpoolLines : ['- 暂无拼车信息，欢迎车主发车位'])
    );
  }

  if (modules.checklistEnabled) {
    lines.push(
      '',
      `物资进度（${unclaimed.length} 项待认领）：`,
      unclaimed.length > 0 ? `- 待认领：${unclaimed.map((i) => i.title).join('、')}` : '- 物资已全部认领完毕 🎉',
      claimed.length > 0
        ? `- 已认领：${claimed.map((i) => `${i.title}(${getMemberName(membersById, i.ownerMemberId)}${i.isDone ? '✓' : ''})`).join('、')}`
        : ''
    );
  }

  lines.push('', `点此直接${actionHints.join(' / ')}：`, shareUrl);
  return lines.filter((l, idx) => l !== '' || lines[idx - 1] !== '').join('\n');
}
