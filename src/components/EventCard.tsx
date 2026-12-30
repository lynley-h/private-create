import { Lock, MapPin, Pin, Repeat, Users, CarFront, CheckSquare, Vote, Clock } from 'lucide-react';
import type {
  CarpoolDoc,
  ChecklistItemDoc,
  EventDoc,
  MemberDoc,
  RsvpDoc,
} from '../types';
import { CATEGORY_META } from '../types';
import {
  formatCreatorTimestamp,
  formatEventTimeSummary,
  getUpcomingOccurrences,
  hasUnseenEventEdit,
  resolveEventModules,
} from '../utils/icsAndSummary';

interface EventCardProps {
  event: EventDoc;
  currentUid: string;
  membersById: Record<string, MemberDoc>;
  rsvps: RsvpDoc[];
  carpools: CarpoolDoc[];
  checklist: ChecklistItemDoc[];
  expensesCount: number;
  ackedEditMillis: number;
  isUnread: boolean;
  selectedDateBadge?: string | null;
  onLocateOnCalendar?: () => void;
  onSelect: () => void;
}

export function EventCard({
  event,
  currentUid,
  membersById,
  rsvps,
  carpools,
  checklist,
  expensesCount,
  ackedEditMillis,
  isUnread,
  selectedDateBadge,
  onLocateOnCalendar,
  onSelect,
}: EventCardProps) {
  const cat = CATEGORY_META[event.category] || CATEGORY_META.other;
  const activeOccurrence = getUpcomingOccurrences(event, 1)[0];
  const creator = membersById[event.creatorId];
  const creatorName = creator?.nickname || '圈内成员';
  const createdTimeText = formatCreatorTimestamp(event.createdAt, false);

  const scopedRsvpsMap = new Map<string, RsvpDoc>();
  for (const r of rsvps) {
    if (r.occurrenceKey === activeOccurrence) scopedRsvpsMap.set(r.memberId, r);
  }
  const scopedRsvps = Array.from(scopedRsvpsMap.values());
  const going = scopedRsvps.filter((r) => r.response === 'going');
  const maybe = scopedRsvps.filter((r) => r.response === 'maybe');
  const goingHeadcount = going.reduce((s, r) => s + 1 + (r.plusOnes || 0), 0);
  const lateOrEarlyCount = going.filter((r) => r.arrivalMode !== 'full').length;
  const myRsvp = scopedRsvps.find((r) => r.memberId === currentUid);

  const modules = resolveEventModules(event, {
    carpoolsCount: carpools.length,
    checklistCount: checklist.length,
    expensesCount,
  });

  const unseenEdit = hasUnseenEventEdit(
    event,
    currentUid,
    myRsvp?.updatedAt?.toMillis?.() || 0,
    ackedEditMillis
  );
  const editorName = event.lastEditedBy ? membersById[event.lastEditedBy]?.nickname || '成员' : '成员';

  const scopedCarpools = carpools.filter((c) => c.occurrenceKey === activeOccurrence);
  const openSeats = scopedCarpools
    .filter((c) => c.type === 'offer')
    .reduce((sum, c) => {
      const used = c.passengers.reduce((ps, p) => ps + (p.seats || 1), 0);
      return sum + Math.max(0, c.totalSeats - used);
    }, 0);

  const scopedChecklist = checklist.filter((c) => c.occurrenceKey === activeOccurrence);
  const doneCount = scopedChecklist.filter((c) => c.isDone).length;
  const unclaimedCount = scopedChecklist.filter((c) => !c.ownerMemberId).length;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`w-full text-left scrapbook-card rounded-3xl p-4 sm:p-5 transition hover:-translate-y-0.5 cursor-pointer relative ${
        selectedDateBadge
          ? 'ring-2 ring-[#FF7340]/70 bg-[#FFFCFA]'
          : unseenEdit
          ? 'ring-1 ring-[#F59E0B]/70'
          : event.isPinned
          ? 'ring-1 ring-[#F5C5A6]'
          : ''
      } ${event.status === 'archived' ? 'opacity-70' : ''}`}
    >
      {/* Top Badges */}
      <div className="flex items-start justify-between gap-2 mb-2.5 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${cat.bg} ${cat.text} ${cat.border}`}
          >
            {cat.emoji} {cat.label}
          </span>
          {event.isPinned && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#2D2A26] text-white">
              <Pin className="w-3 h-3" /> 置顶
            </span>
          )}
          {event.isLocked && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#FEF3C7] text-[#92400E] border border-[#F5D68B]">
              <Lock className="w-3 h-3" /> 已锁定
            </span>
          )}
          {event.timeMode === 'recurring' && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F2ECFE] text-[#6A3EC8]">
              <Repeat className="w-3 h-3" /> 循环局
            </span>
          )}
          {event.timeMode === 'polling' && !event.selectedSlotId && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#E9F5FE] text-[#1D6FA5]">
              <Vote className="w-3 h-3" /> 凑时间
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          {selectedDateBadge ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFF0E8] text-[#C8532B] border border-[#F6C8AD] text-[10px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF7340]" />
              {selectedDateBadge}
            </span>
          ) : (
            onLocateOnCalendar && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onLocateOnCalendar();
                }}
                className="px-2 py-0.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[10px] font-medium text-[#6B6155] hover:bg-[#EFEAE0] hover:text-[#2D2A26] transition cursor-pointer"
              >
                在日历定位
              </button>
            )
          )}
          {unseenEdit ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[11px] font-bold shrink-0">
              ⚡ {myRsvp ? '报名后有变更' : '活动有更新'}
            </span>
          ) : (
            isUnread && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFF0E8] text-[#D94F21] text-[10px] font-bold shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF6D38] animate-pulse" />
                新动态
              </span>
            )
          )}
        </div>
      </div>

      {/* Title & Time/Location/Creator */}
      <h3 className="font-bold text-[16px] sm:text-[17px] text-[#2D2A26] leading-snug mb-1.5">
        {event.title}
      </h3>

      <div className="space-y-1 text-xs text-[#6B6155]">
        <div className="flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5 text-[#9B8E7E] shrink-0" />
          <span className="truncate">{formatEventTimeSummary(event, activeOccurrence)}</span>
        </div>
        {event.location && (
          <div className="flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#9B8E7E] shrink-0" />
            <span className="truncate">{event.location}</span>
          </div>
        )}
        <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#7D7162]">
          <span
            className="w-[18px] h-[18px] rounded-full inline-flex items-center justify-center text-[11px] text-white shrink-0"
            style={{ backgroundColor: creator?.avatarColor || '#9B8E7E' }}
          >
            {creator?.avatarEmoji || '🙂'}
          </span>
          <span className="truncate">
            <strong className="font-semibold text-[#4A4239]">{creatorName}</strong> 发起
            {createdTimeText ? ` · ${createdTimeText}` : ''}
          </span>
        </div>
      </div>

      {/* Unseen Edit Summary Bar */}
      {unseenEdit && (
        <div className="mt-2.5 rounded-xl bg-[#FFFBEB] border border-[#FCD34D] px-3 py-1.5 text-[11px] text-[#92400E] flex items-center gap-1.5">
          <span className="shrink-0">📢</span>
          <span className="truncate">
            <strong className="font-semibold">{editorName}</strong> {event.lastEditSummary || '更新了活动信息'}
          </span>
        </div>
      )}

      {/* Stats Strip (only shows enabled optional modules) */}
      <div className="mt-3 pt-3 border-t border-dashed border-[#EFE7DB] flex flex-wrap gap-2 text-[11px] font-medium">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FAF8F4] border border-[#EDE6DA] text-[#3F3A33]">
          <Users className="w-3.5 h-3.5 text-[#FF7340]" />
          {goingHeadcount} 人参加{maybe.length > 0 ? ` · ${maybe.length} 待定` : ''}
          {lateOrEarlyCount > 0 ? ` · ${lateOrEarlyCount} 错峰` : ''}
        </span>

        {modules.carpoolEnabled && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#E9F5FE] text-[#1D6FA5]">
            <CarFront className="w-3.5 h-3.5" />
            {scopedCarpools.length > 0
              ? openSeats > 0
                ? `顺路余 ${openSeats} 位`
                : `${scopedCarpools.length} 条拼车`
              : '拼车已开启'}
          </span>
        )}

        {modules.checklistEnabled && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#F2ECFE] text-[#6A3EC8]">
            <CheckSquare className="w-3.5 h-3.5" />
            {scopedChecklist.length > 0
              ? `物资 ${doneCount}/${scopedChecklist.length}${unclaimedCount > 0 ? ` · ${unclaimedCount} 待认领` : ''}`
              : '物资已开启'}
          </span>
        )}

        {modules.aaEnabled && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FFF6F0] text-[#C8532B]">
            ¥ {event.aaLocked ? 'AA已锁定' : '已开启AA'}
          </span>
        )}
      </div>
    </div>
  );
}
