import type { Timestamp } from 'firebase/firestore';

export type MemberRole = 'owner' | 'co_admin' | 'member';
export type EventCategory = 'newyear' | 'ski' | 'game' | 'dinner' | 'other';
export type TimeMode = 'single' | 'recurring' | 'polling';
export type RecurrenceFreq = 'none' | 'weekly' | 'biweekly';
export type EditPolicy = 'all_members' | 'host_admin_only';
export type RsvpResponse = 'going' | 'maybe' | 'cant';
export type ArrivalMode = 'full' | 'late' | 'early_leave' | 'both';
export type ChecklistCategory = 'food' | 'gear' | 'booking' | 'other';
export type ExpenseCategory = 'stay' | 'ticket' | 'food' | 'transport' | 'other';
export type SplitMode = 'all_weighted' | 'all_equal' | 'custom';
export type SettlementStatus = 'pending' | 'sent' | 'confirmed';

export interface CandidateSlot {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  label: string;
}

export interface CircleDoc {
  id: string;
  name: string;
  inviteCode?: string;
  inviteEnabled?: boolean;
  ownerId: string;
  adminIds: string[];
  memberIds: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CircleInviteSecretDoc {
  inviteCode: string;
  inviteEnabled: boolean;
  updatedAt?: Timestamp;
}

export interface MemberDoc {
  uid: string;
  circleId: string;
  nickname: string;
  avatarEmoji: string;
  avatarColor: string;
  role: MemberRole;
  isRemoved: boolean;
  joinedAt?: Timestamp;
  lastSeenAt?: Timestamp;
}

export interface AvailabilityDoc {
  id: string;
  circleId: string;
  memberId: string;
  kind: 'single' | 'recurring';
  startDate: string;
  endDate: string;
  weekdays: number[];
  timeHint: string;
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface EventDoc {
  id: string;
  circleId: string;
  creatorId: string;
  title: string;
  category: EventCategory;
  timeMode: TimeMode;
  startAt: string;
  endAt: string;
  recurrenceFreq: RecurrenceFreq;
  recurrenceWeekday: number;
  recurrenceTime: string;
  recurrenceDurationMins: number;
  candidateSlots: CandidateSlot[];
  selectedSlotId: string;
  location: string;
  description: string;
  editPolicy: EditPolicy;
  isLocked: boolean;
  isPinned: boolean;
  carpoolEnabled?: boolean;
  checklistEnabled?: boolean;
  aaEnabled: boolean;
  aaLocked: boolean;
  status: 'active' | 'archived';
  lastEditedAt?: Timestamp;
  lastEditedBy?: string;
  lastEditSummary?: string;
  lastLogId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PollVoteDoc {
  id: string;
  circleId: string;
  eventId: string;
  memberId: string;
  slotIds: string[];
  updatedAt?: Timestamp;
}

export interface RsvpDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  memberId: string;
  response: RsvpResponse;
  arrivalMode: ArrivalMode;
  lateTime: string;
  leaveTime: string;
  plusOnes: number;
  note: string;
  lastLogId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface CarpoolPassenger {
  memberId: string;
  seats: number;
  note: string;
}

export interface CarpoolDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  driverId: string;
  type: 'offer' | 'request';
  routeInfo: string;
  departTime: string;
  totalSeats: number;
  note: string;
  passengers: CarpoolPassenger[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChecklistItemDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  createdBy: string;
  category: ChecklistCategory;
  title: string;
  ownerMemberId: string;
  isDone: boolean;
  lastLogId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ExpenseDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  createdBy: string;
  payerMemberId: string;
  category: ExpenseCategory;
  title: string;
  amountCents: number;
  splitMode: SplitMode;
  splitWeights: Record<string, number>;
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SettlementDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  fromMemberId: string;
  toMemberId: string;
  amountCents: number;
  status: SettlementStatus;
  updatedAt?: Timestamp;
}

export interface CommentDoc {
  id: string;
  circleId: string;
  eventId: string;
  occurrenceKey: string;
  authorId: string;
  content: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ActivityLogDoc {
  id: string;
  circleId: string;
  eventId: string;
  actorMemberId: string;
  actionType: string;
  summary: string;
  targetId?: string;
  createdAt?: Timestamp;
}

export const CATEGORY_META: Record<
  EventCategory,
  { label: string; emoji: string; bg: string; text: string; border: string }
> = {
  newyear: {
    label: '跨年聚会',
    emoji: '✨',
    bg: 'bg-[#FFF0E8]',
    text: 'text-[#C8532B]',
    border: 'border-[#F7C5A8]',
  },
  ski: {
    label: '滑雪出游',
    emoji: '⛷️',
    bg: 'bg-[#E9F5FE]',
    text: 'text-[#1D6FA5]',
    border: 'border-[#B6DCF8]',
  },
  game: {
    label: '游戏开黑',
    emoji: '🎮',
    bg: 'bg-[#F2ECFE]',
    text: 'text-[#6A3EC8]',
    border: 'border-[#D5C3FA]',
  },
  dinner: {
    label: '聚餐桌游',
    emoji: '🍲',
    bg: 'bg-[#FEF6E4]',
    text: 'text-[#A66717]',
    border: 'border-[#F4D99E]',
  },
  other: {
    label: '其他活动',
    emoji: '🎉',
    bg: 'bg-[#ECF8F3]',
    text: 'text-[#1E7A5B]',
    border: 'border-[#B8E3D3]',
  },
};

export const CATEGORY_DEFAULT_MODULES: Record<
  EventCategory,
  { carpoolEnabled: boolean; checklistEnabled: boolean; aaEnabled: boolean }
> = {
  newyear: { carpoolEnabled: true, checklistEnabled: true, aaEnabled: true },
  ski: { carpoolEnabled: true, checklistEnabled: true, aaEnabled: true },
  game: { carpoolEnabled: false, checklistEnabled: false, aaEnabled: false },
  dinner: { carpoolEnabled: false, checklistEnabled: false, aaEnabled: true },
  other: { carpoolEnabled: false, checklistEnabled: false, aaEnabled: false },
};

export const CHECKLIST_CATEGORY_META: Record<ChecklistCategory, { label: string; emoji: string }> = {
  food: { label: '食物酒水', emoji: '🍕' },
  gear: { label: '桌游卡牌设备', emoji: '🎲' },
  booking: { label: '订票与住宿', emoji: '🎫' },
  other: { label: '其他物资', emoji: '📦' },
};

export const EXPENSE_CATEGORY_META: Record<ExpenseCategory, { label: string; emoji: string }> = {
  stay: { label: '住宿场地', emoji: '🏠' },
  ticket: { label: '门票雪票', emoji: '🎿' },
  food: { label: '餐饮食材', emoji: '🥩' },
  transport: { label: '油费过路', emoji: '🚗' },
  other: { label: '其他花销', emoji: '🧾' },
};

export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
