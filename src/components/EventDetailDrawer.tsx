import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CalendarPlus,
  CarFront,
  Check,
  CheckSquare,
  Clock,
  Copy,
  Edit3,
  Lock,
  MapPin,
  MessageCircle,
  Pin,
  Plus,
  ReceiptText,
  Trash2,
  Unlock,
  Users,
  Vote,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ActivityLogDoc,
  ArrivalMode,
  AvailabilityDoc,
  CarpoolDoc,
  ChecklistCategory,
  ChecklistItemDoc,
  CommentDoc,
  EventDoc,
  ExpenseCategory,
  ExpenseDoc,
  MemberDoc,
  PollVoteDoc,
  RsvpDoc,
  RsvpResponse,
  SettlementDoc,
  SettlementStatus,
  SplitMode,
} from '../types';
import {
  CATEGORY_META,
  CHECKLIST_CATEGORY_META,
  EXPENSE_CATEGORY_META,
} from '../types';
import {
  computeAaSettlement,
  formatYuan,
  parseYuanToCents,
} from '../utils/aaSettlement';
import { addActivityLogToBatch } from '../utils/activityLog';
import {
  buildWechatSummary,
  doesAvailabilityMatchDate,
  downloadIcsFile,
  formatCreatorTimestamp,
  formatEventTimeSummary,
  formatShortDate,
  getUpcomingOccurrences,
  hasUnseenEventEdit,
  resolveEventModules,
} from '../utils/icsAndSummary';
import { apiRequest } from '../utils/api';

interface EventDetailDrawerProps {
  circleId: string;
  event: EventDoc;
  currentUid: string;
  isAdmin: boolean;
  members: MemberDoc[];
  membersById: Record<string, MemberDoc>;
  availabilities: AvailabilityDoc[];
  pollVotes: PollVoteDoc[];
  rsvps: RsvpDoc[];
  carpools: CarpoolDoc[];
  checklist: ChecklistItemDoc[];
  expenses: ExpenseDoc[];
  settlements: SettlementDoc[];
  comments: CommentDoc[];
  activityLogs: ActivityLogDoc[];
  ackedEditMillis: number;
  onAckEdit: (eventId: string, editMillis: number) => void;
  initialOccurrenceKey?: string | null;
  focusSlotId?: string | null;
  onClose: () => void;
  onEdit: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function EventDetailDrawer({
  circleId,
  event,
  currentUid,
  isAdmin,
  members,
  membersById,
  availabilities,
  pollVotes,
  rsvps,
  carpools,
  checklist,
  expenses,
  settlements,
  comments,
  activityLogs,
  ackedEditMillis,
  onAckEdit,
  initialOccurrenceKey,
  focusSlotId,
  onClose,
  onEdit,
  onNotify,
}: EventDetailDrawerProps) {
  const occurrences = useMemo(() => {
    const base = getUpcomingOccurrences(event, 4);
    if (
      event.timeMode === 'recurring' &&
      initialOccurrenceKey &&
      initialOccurrenceKey !== 'once' &&
      !base.includes(initialOccurrenceKey)
    ) {
      return [...base, initialOccurrenceKey].sort();
    }
    return base;
  }, [event, initialOccurrenceKey]);
  const [occurrenceKey, setOccurrenceKey] = useState<string>(
    initialOccurrenceKey && occurrences.includes(initialOccurrenceKey)
      ? initialOccurrenceKey
      : occurrences[0] || 'once'
  );
  useEffect(() => {
    if (event.timeMode !== 'recurring') {
      setOccurrenceKey('once');
      return;
    }
    if (initialOccurrenceKey && initialOccurrenceKey !== 'once' && occurrences.includes(initialOccurrenceKey)) {
      setOccurrenceKey(initialOccurrenceKey);
      return;
    }
    setOccurrenceKey((prev) => (occurrences.includes(prev) ? prev : occurrences[0] || 'once'));
  }, [event.id, event.timeMode, initialOccurrenceKey, occurrences]);
  const effectiveOcc = occurrences.includes(occurrenceKey) ? occurrenceKey : occurrences[0] || 'once';

  const [activeTab, setActiveTab] = useState<'rsvp' | 'chat' | 'carpool' | 'checklist' | 'aa'>('rsvp');
  const [showCopyMenu, setShowCopyMenu] = useState(false);
  const [showModuleMenu, setShowModuleMenu] = useState(false);
  const [isEditingRsvp, setIsEditingRsvp] = useState(false);

  const isArchived = event.status === 'archived';
  const isCreator = event.creatorId === currentUid;
  const canManageLock = isCreator || isAdmin;
  const canCoEdit =
    !isArchived && (canManageLock || (event.editPolicy === 'all_members' && !event.isLocked));
  const canEnableAaOnly =
    !isArchived && !canCoEdit && !event.aaLocked && !event.aaEnabled;
  const cat = CATEGORY_META[event.category] || CATEGORY_META.other;
  const creatorMember = membersById[event.creatorId];
  const creatorName = creatorMember?.nickname || '圈内成员';
  const createdFullText = formatCreatorTimestamp(event.createdAt, true);
  const editorName = event.lastEditedBy ? membersById[event.lastEditedBy]?.nickname || '成员' : '成员';
  const lastEditedText = formatCreatorTimestamp(event.lastEditedAt, false);

  const activeMembers = useMemo(() => members.filter((m) => !m.isRemoved), [members]);

  // Event-wide counts for legacy module backward compatibility
  const eventCarpoolsCount = useMemo(
    () => carpools.filter((c) => c.eventId === event.id).length,
    [carpools, event.id]
  );
  const eventChecklistCount = useMemo(
    () => checklist.filter((c) => c.eventId === event.id).length,
    [checklist, event.id]
  );
  const eventExpensesCount = useMemo(
    () => expenses.filter((e) => e.eventId === event.id).length,
    [expenses, event.id]
  );
  const modules = useMemo(
    () =>
      resolveEventModules(event, {
        carpoolsCount: eventCarpoolsCount,
        checklistCount: eventChecklistCount,
        expensesCount: eventExpensesCount,
      }),
    [event, eventCarpoolsCount, eventChecklistCount, eventExpensesCount]
  );

  // Scoped sub-collections by occurrence (deduplicated by memberId as defense in depth)
  const scopedRsvps = useMemo(() => {
    const map = new Map<string, RsvpDoc>();
    for (const r of rsvps) {
      if (r.eventId === event.id && r.occurrenceKey === effectiveOcc) map.set(r.memberId, r);
    }
    return Array.from(map.values());
  }, [rsvps, event.id, effectiveOcc]);
  const myRsvp = scopedRsvps.find((r) => r.memberId === currentUid);

  const unseenEdit = hasUnseenEventEdit(
    event,
    currentUid,
    myRsvp?.updatedAt?.toMillis?.() || 0,
    ackedEditMillis
  );

  useEffect(() => {
    if (
      (activeTab === 'carpool' && !modules.carpoolEnabled) ||
      (activeTab === 'checklist' && !modules.checklistEnabled) ||
      (activeTab === 'aa' && !modules.aaEnabled)
    ) {
      setActiveTab('rsvp');
    }
  }, [activeTab, modules.carpoolEnabled, modules.checklistEnabled, modules.aaEnabled]);

  useEffect(() => {
    setIsEditingRsvp(false);
    setShowModuleMenu(false);
  }, [event.id, effectiveOcc]);

  const scopedCarpools = useMemo(
    () => carpools.filter((c) => c.eventId === event.id && c.occurrenceKey === effectiveOcc),
    [carpools, event.id, effectiveOcc]
  );
  const scopedChecklist = useMemo(
    () => checklist.filter((c) => c.eventId === event.id && c.occurrenceKey === effectiveOcc),
    [checklist, event.id, effectiveOcc]
  );
  const scopedExpenses = useMemo(
    () => expenses.filter((e) => e.eventId === event.id && e.occurrenceKey === effectiveOcc),
    [expenses, event.id, effectiveOcc]
  );
  const scopedSettlements = useMemo(
    () => settlements.filter((s) => s.eventId === event.id && s.occurrenceKey === effectiveOcc),
    [settlements, event.id, effectiveOcc]
  );
  const scopedComments = useMemo(
    () =>
      comments
        .filter((c) => c.eventId === event.id && c.occurrenceKey === effectiveOcc)
        .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)),
    [comments, event.id, effectiveOcc]
  );
  const scopedLogs = useMemo(
    () =>
      activityLogs
        .filter((l) => l.eventId === event.id)
        .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)),
    [activityLogs, event.id]
  );
  const scopedVotes = useMemo(() => {
    const map = new Map<string, PollVoteDoc>();
    for (const v of pollVotes) {
      if (v.eventId === event.id) map.set(v.memberId, v);
    }
    return Array.from(map.values());
  }, [pollVotes, event.id]);
  const myVote = scopedVotes.find((v) => v.memberId === currentUid);

  const shareUrl = `${window.location.origin}/?circle=${circleId}&event=${event.id}`;

  // ---- RSVP State ----
  const [rsvpResp, setRsvpResp] = useState<RsvpResponse>(myRsvp?.response || 'going');
  const [arrivalMode, setArrivalMode] = useState<ArrivalMode>(myRsvp?.arrivalMode || 'full');
  const [lateTime, setLateTime] = useState(myRsvp?.lateTime || '20:30');
  const [leaveTime, setLeaveTime] = useState(myRsvp?.leaveTime || '22:00');
  const [plusOnes, setPlusOnes] = useState(myRsvp?.plusOnes || 0);
  const [rsvpNote, setRsvpNote] = useState(myRsvp?.note || '');
  const [savingRsvp, setSavingRsvp] = useState(false);

  useEffect(() => {
    setRsvpResp(myRsvp?.response || 'going');
    setArrivalMode(myRsvp?.arrivalMode || 'full');
    setLateTime(myRsvp?.lateTime || '20:30');
    setLeaveTime(myRsvp?.leaveTime || '22:00');
    setPlusOnes(myRsvp?.plusOnes || 0);
    setRsvpNote(myRsvp?.note || '');
  }, [effectiveOcc, myRsvp?.id, myRsvp?.updatedAt?.toMillis?.()]);

  // ---- Carpool State ----
  const [carType, setCarType] = useState<'offer' | 'request'>('offer');
  const [routeInfo, setRouteInfo] = useState('');
  const [departTime, setDepartTime] = useState('');
  const [totalSeats, setTotalSeats] = useState(3);
  const [carNote, setCarNote] = useState('');
  const [seatBusy, setSeatBusy] = useState<string | null>(null);

  // ---- Checklist State ----
  const [newItemCat, setNewItemCat] = useState<ChecklistCategory>('food');
  const [newItemTitle, setNewItemTitle] = useState('');

  // ---- AA Expense State ----
  const [expTitle, setExpTitle] = useState('');
  const [expYuan, setExpYuan] = useState('');
  const [expCategory, setExpCategory] = useState<ExpenseCategory>('food');
  const [expPayer, setExpPayer] = useState(currentUid);
  const [splitMode, setSplitMode] = useState<SplitMode>('all_weighted');
  const [customSplitIds, setCustomSplitIds] = useState<string[]>([]);

  // ---- Comment State ----
  const [commentText, setCommentText] = useState('');

  // ---- Top Actions ----
  const toggleLock = async () => {
    const path = `circles/${circleId}/events/${event.id}`;
    const summary = !event.isLocked ? '锁定了活动时间与地点' : '解锁了活动时间与地点';
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'event_lock',
        summary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        isLocked: !event.isLocked,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onNotify(!event.isLocked ? '已锁定活动时间地点' : '已解除锁定');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const togglePin = async () => {
    const path = `circles/${circleId}/events/${event.id}`;
    try {
      await updateDoc(doc(db, path), { isPinned: !event.isPinned, updatedAt: serverTimestamp() });
      onNotify(!event.isPinned ? '已置顶该活动' : '已取消置顶');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const toggleArchive = async () => {
    const nextStatus = event.status === 'archived' ? 'active' : 'archived';
    const path = `circles/${circleId}/events/${event.id}`;
    const summary = nextStatus === 'archived' ? '归档了活动' : '恢复了活动';
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'event_archive',
        summary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        status: nextStatus,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onNotify(nextStatus === 'archived' ? '活动已归档' : '活动已恢复');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleDeleteEvent = async () => {
    if (!window.confirm(`确定要彻底删除「${event.title}」吗？`)) return;
    const path = `circles/${circleId}/events/${event.id}`;
    try {
      await deleteDoc(doc(db, path));
      onNotify('活动已删除');
      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const handleCopySummary = async (mode: 'full' | 'ping' | 'aa') => {
    const text = buildWechatSummary({
      mode,
      event,
      occurrenceKey: effectiveOcc,
      membersById,
      rsvps: scopedRsvps,
      carpools: scopedCarpools,
      checklist: scopedChecklist,
      expenses: scopedExpenses,
      shareUrl,
    });
    await navigator.clipboard.writeText(text);
    setShowCopyMenu(false);
    onNotify(mode === 'aa' ? '已复制 AA 结算清单' : mode === 'ping' ? '已复制催报名文案' : '已复制完整进度摘要');
  };

  const handleExportIcs = () => {
    const ok = downloadIcsFile(event, shareUrl);
    if (ok) onNotify('已生成日历文件，打开即可加入手机日历');
    else onNotify('活动时间尚未敲定，暂无法导出日历', true);
  };

  // ---- Polling Votes ----
  const toggleVoteSlot = async (slotId: string) => {
    if (isArchived || event.isLocked || event.timeMode !== 'polling') {
      onNotify(isArchived ? '活动已归档，无法继续投票' : '投票已锁定，无法更改', true);
      return;
    }
    const docId = `${event.id}_${currentUid}`;
    const path = `circles/${circleId}/pollVotes/${docId}`;
    const validSlotIds = new Set(event.candidateSlots.map((s) => s.id));
    const current = (myVote?.slotIds || []).filter((id) => validSlotIds.has(id));
    const next = current.includes(slotId) ? current.filter((x) => x !== slotId) : [...current, slotId];
    try {
      await setDoc(doc(db, path), {
        circleId,
        eventId: event.id,
        memberId: currentUid,
        slotIds: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const finalizePollingSlot = async (slotId: string) => {
    if (isArchived || event.isLocked) return;
    const slot = event.candidateSlots.find((s) => s.id === slotId);
    if (!slot) return;
    const path = `circles/${circleId}/events/${event.id}`;
    const rawStart = (slot.startTime || '').slice(0, 5);
    const rawEnd = (slot.endTime || '').slice(0, 5);
    const slotStart = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawStart) ? rawStart : '10:00';
    const slotEnd = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawEnd) ? rawEnd : '20:00';
    const summary = `敲定日期为 ${slot.date}（${slotStart}-${slotEnd}）并锁定时间`;
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'event_locked',
        summary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        selectedSlotId: slotId,
        startAt: `${slot.date}T${slotStart}`,
        endAt: `${slot.date}T${slotEnd}`,
        isLocked: true,
        lastEditedAt: serverTimestamp(),
        lastEditedBy: currentUid,
        lastEditSummary: summary,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onAckEdit(event.id, Date.now() + 60000);
      onNotify(`已敲定 ${slot.date} 并锁定！`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  // ---- Optional Module Quick Toggle ----
  const handleToggleModule = async (key: 'carpoolEnabled' | 'checklistEnabled' | 'aaEnabled') => {
    if (isArchived) {
      onNotify('活动已归档，恢复后可调整筹备模块', true);
      return;
    }
    const currentVal = modules[key];
    const nextVal = !currentVal;
    const path = `circles/${circleId}/events/${event.id}`;
    const label = key === 'carpoolEnabled' ? '顺路拼车' : key === 'checklistEnabled' ? '物资分工' : 'AA 账单';
    setShowModuleMenu(false);

    if (key === 'aaEnabled' && !nextVal && eventExpensesCount > 0) {
      onNotify('已有账单记录，暂不能隐藏 AA 账单', true);
      return;
    }

    if (!canCoEdit) {
      if (key === 'aaEnabled' && nextVal && canEnableAaOnly) {
        const aaSummary = '开启了「AA 账单」模块';
        try {
          const batch = writeBatch(db);
          const logId = addActivityLogToBatch(batch, {
            circleId,
            actorMemberId: currentUid,
            actionType: 'aa_enabled',
            summary: aaSummary,
            eventId: event.id,
          });
          batch.update(doc(db, path), {
            aaEnabled: true,
            lastEditedAt: serverTimestamp(),
            lastEditedBy: currentUid,
            lastEditSummary: aaSummary,
            lastLogId: logId,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          onAckEdit(event.id, Date.now() + 60000);
          setActiveTab('aa');
          onNotify('已开启 AA 账单记账');
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      }
      return;
    }

    if (key === 'aaEnabled' && event.aaLocked && !isAdmin) {
      onNotify('AA 账单已锁定，如需修改请联系管理员', true);
      return;
    }

    const isEnablingAa = key === 'aaEnabled' && nextVal;
    const summary = isEnablingAa ? '开启了「AA 账单」模块' : `${nextVal ? '开启了' : '隐藏了'}「${label}」模块`;
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: isEnablingAa ? 'aa_enabled' : 'event_updated',
        summary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        [key]: nextVal,
        lastEditedAt: serverTimestamp(),
        lastEditedBy: currentUid,
        lastEditSummary: summary,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onAckEdit(event.id, Date.now() + 60000);
      if (nextVal) {
        setActiveTab(key === 'carpoolEnabled' ? 'carpool' : key === 'checklistEnabled' ? 'checklist' : 'aa');
        onNotify(`已开启「${label}」`);
      } else {
        onNotify(`已隐藏「${label}」（历史记录仍会保留）`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  // ---- RSVP Save ----
  const handleSaveRsvp = async () => {
    if (savingRsvp) return;
    if (isArchived) {
      onNotify('活动已归档，恢复后可修改报名', true);
      return;
    }
    setSavingRsvp(true);
    const docId = `${event.id}_${effectiveOcc}_${currentUid}`;
    const path = `circles/${circleId}/rsvps/${docId}`;
    const cleanHhMm = (v: string, fallback: string) =>
      /^([01]\d|2[0-3]):[0-5]\d$/.test((v || '').slice(0, 5)) ? v.slice(0, 5) : fallback;
    const normalizedArrival = rsvpResp === 'cant' ? 'full' : arrivalMode;
    const normalizedLate =
      rsvpResp !== 'cant' && (normalizedArrival === 'late' || normalizedArrival === 'both')
        ? cleanHhMm(lateTime, '20:30')
        : '';
    const normalizedLeave =
      rsvpResp !== 'cant' && (normalizedArrival === 'early_leave' || normalizedArrival === 'both')
        ? cleanHhMm(leaveTime, '22:00')
        : '';
    const normalizedPlus = rsvpResp === 'cant' ? 0 : Math.min(10, Math.max(0, Math.round(plusOnes)));
    const normalizedNote = rsvpNote.trim().slice(0, 200);
    const respLabel = rsvpResp === 'going' ? '参加' : rsvpResp === 'maybe' ? '待定' : '暂不去';
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'rsvp_updated',
        summary: `更新报名为「${respLabel}${normalizedPlus > 0 ? ` +${normalizedPlus}` : ''}」`,
        eventId: event.id,
        targetId: docId,
      });
      if (myRsvp) {
        batch.update(doc(db, path), {
          response: rsvpResp,
          arrivalMode: normalizedArrival,
          lateTime: normalizedLate,
          leaveTime: normalizedLeave,
          plusOnes: normalizedPlus,
          note: normalizedNote,
          lastLogId: logId,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, path), {
          circleId,
          eventId: event.id,
          occurrenceKey: effectiveOcc,
          memberId: currentUid,
          response: rsvpResp,
          arrivalMode: normalizedArrival,
          lateTime: normalizedLate,
          leaveTime: normalizedLeave,
          plusOnes: normalizedPlus,
          note: normalizedNote,
          lastLogId: logId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      const editMs = event.lastEditedAt?.toMillis?.() || 0;
      if (editMs > 0) onAckEdit(event.id, editMs);
      setIsEditingRsvp(false);
      onNotify('报名状态已保存并自动收起！');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    } finally {
      setSavingRsvp(false);
    }
  };

  // ---- Carpool ----
  const handleAddCarpool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routeInfo.trim()) return;
    if (isArchived) {
      onNotify('活动已归档，恢复后可发布拼车', true);
      return;
    }
    const colPath = `circles/${circleId}/carpools`;
    const cleanRoute = routeInfo.trim().slice(0, 200);
    try {
      const newCarpoolRef = doc(collection(db, colPath));
      const batch = writeBatch(db);
      batch.set(newCarpoolRef, {
        circleId,
        eventId: event.id,
        occurrenceKey: effectiveOcc,
        driverId: currentUid,
        type: carType,
        routeInfo: cleanRoute,
        departTime: departTime.trim().slice(0, 40),
        totalSeats: carType === 'offer' ? Math.min(20, Math.max(1, Math.round(totalSeats))) : 0,
        note: carNote.trim().slice(0, 200),
        passengers: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'carpool_added',
        summary: `发布了${carType === 'offer' ? '顺路车位' : '求捎带请求'}：${cleanRoute}`,
        eventId: event.id,
        targetId: newCarpoolRef.id,
        deterministicId: `carpool_added_${newCarpoolRef.id}`,
      });
      await batch.commit();
      setRouteInfo('');
      setDepartTime('');
      setCarNote('');
      onNotify('拼车信息已发布');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, colPath);
    }
  };

  const handleSeatAction = async (carpoolId: string, action: 'join' | 'leave' | 'claim' | 'unclaim') => {
    setSeatBusy(carpoolId);
    try {
      await apiRequest(`/api/circles/${circleId}/carpools/${carpoolId}/seat`, {
        method: 'POST',
        body: JSON.stringify({ action, seats: 1 }),
      });
      onNotify(
        action === 'join'
          ? '占座成功！'
          : action === 'leave'
          ? '已取消占座'
          : action === 'claim'
          ? '已认领顺路捎带'
          : '已取消认领'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败', true);
    } finally {
      setSeatBusy(null);
    }
  };

  const handleDeleteCarpool = async (carpoolId: string) => {
    const target = scopedCarpools.find((c) => c.id === carpoolId);
    if (!isAdmin) {
      if (isArchived) {
        onNotify('活动已归档，无法删除拼车信息', true);
        return;
      }
      if (target && target.passengers.length > 0) {
        onNotify('已有同行人占座，如需取消请联系管理员', true);
        return;
      }
    }
    const path = `circles/${circleId}/carpools/${carpoolId}`;
    try {
      await deleteDoc(doc(db, path));
      onNotify('已删除该条拼车信息');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // ---- Checklist ----
  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItemTitle.trim()) return;
    if (isArchived) {
      onNotify('活动已归档，恢复后可添加物资', true);
      return;
    }
    const colPath = `circles/${circleId}/checklist`;
    const cleanTitle = newItemTitle.trim().slice(0, 120);
    try {
      const newItemRef = doc(collection(db, colPath));
      const batch = writeBatch(db);
      batch.set(newItemRef, {
        circleId,
        eventId: event.id,
        occurrenceKey: effectiveOcc,
        createdBy: currentUid,
        category: newItemCat,
        title: cleanTitle,
        ownerMemberId: '',
        isDone: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'checklist_added',
        summary: `新增待办物资「${cleanTitle}」`,
        eventId: event.id,
        targetId: newItemRef.id,
        deterministicId: `checklist_added_${newItemRef.id}`,
      });
      await batch.commit();
      setNewItemTitle('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, colPath);
    }
  };

  const handleClaimChecklist = async (item: ChecklistItemDoc) => {
    if (isArchived && !isAdmin) {
      onNotify('活动已归档，恢复后可认领物资', true);
      return;
    }
    const path = `circles/${circleId}/checklist/${item.id}`;
    const releasing = Boolean(item.ownerMemberId);
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'checklist_claim',
        summary: releasing ? `取消认领了「${item.title}」` : `认领了「${item.title}」`,
        eventId: event.id,
        targetId: item.id,
      });
      if (releasing) {
        batch.update(doc(db, path), {
          ownerMemberId: '',
          isDone: false,
          lastLogId: logId,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(doc(db, path), {
          ownerMemberId: currentUid,
          lastLogId: logId,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleToggleChecklistDone = async (item: ChecklistItemDoc) => {
    if (isArchived && !isAdmin) {
      onNotify('活动已归档，恢复后可勾选物资', true);
      return;
    }
    const path = `circles/${circleId}/checklist/${item.id}`;
    const nextDone = !item.isDone;
    try {
      if (nextDone && !item.ownerMemberId) {
        const batch = writeBatch(db);
        const logId = addActivityLogToBatch(batch, {
          circleId,
          actorMemberId: currentUid,
          actionType: 'checklist_claim',
          summary: `认领了「${item.title}」`,
          eventId: event.id,
          targetId: item.id,
        });
        batch.update(doc(db, path), {
          isDone: true,
          ownerMemberId: currentUid,
          lastLogId: logId,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        await updateDoc(doc(db, path), {
          isDone: nextDone,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleDeleteChecklist = async (itemId: string) => {
    if (isArchived && !isAdmin) {
      onNotify('活动已归档，无法删除物资', true);
      return;
    }
    const path = `circles/${circleId}/checklist/${itemId}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // ---- AA Expenses ----
  const aaResult = useMemo(() => computeAaSettlement(scopedExpenses), [scopedExpenses]);

  const handleEnableAa = async () => {
    if (isArchived) {
      onNotify('活动已归档，恢复后可开启 AA 记账', true);
      return;
    }
    const path = `circles/${circleId}/events/${event.id}`;
    const aaSummary = '开启了「AA 账单」模块';
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'aa_enabled',
        summary: aaSummary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        aaEnabled: true,
        lastEditedAt: serverTimestamp(),
        lastEditedBy: currentUid,
        lastEditSummary: aaSummary,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onAckEdit(event.id, Date.now() + 60000);
      onNotify('已开启 AA 账单记账');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleToggleAaLock = async () => {
    const path = `circles/${circleId}/events/${event.id}`;
    const summary = !event.aaLocked ? '锁定了 AA 账单' : '解锁了 AA 账单';
    try {
      const batch = writeBatch(db);
      const logId = addActivityLogToBatch(batch, {
        circleId,
        actorMemberId: currentUid,
        actionType: 'aa_lock',
        summary,
        eventId: event.id,
      });
      batch.update(doc(db, path), {
        aaLocked: !event.aaLocked,
        lastLogId: logId,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      onNotify(!event.aaLocked ? 'AA 账单已锁定' : 'AA 账单已解锁');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = parseYuanToCents(expYuan);
    if (!expTitle.trim() || amountCents <= 0) {
      onNotify('请填写消费项目及大于 0 的金额', true);
      return;
    }
    if (amountCents > 100000000) {
      onNotify('单笔金额不能超过 ¥1,000,000.00', true);
      return;
    }

    const goingRsvps = scopedRsvps.filter((r) => r.response === 'going');
    const weights: Record<string, number> = {};
    if (splitMode === 'custom') {
      const picks = customSplitIds.length > 0 ? customSplitIds : [currentUid];
      for (const uid of picks) {
        weights[uid] = 1;
      }
    } else if (goingRsvps.length > 0) {
      for (const r of goingRsvps) {
        weights[r.memberId] = splitMode === 'all_weighted' ? 1 + (r.plusOnes || 0) : 1;
      }
    } else {
      for (const m of activeMembers) {
        weights[m.uid] = 1;
      }
    }

    try {
      await apiRequest(`/api/circles/${circleId}/expenses`, {
        method: 'POST',
        body: JSON.stringify({
          eventId: event.id,
          occurrenceKey: effectiveOcc,
          payerMemberId: expPayer || currentUid,
          category: expCategory,
          title: expTitle.trim().slice(0, 120),
          amountCents,
          splitMode,
          splitWeights: weights,
          note: '',
        }),
      });
      setExpTitle('');
      setExpYuan('');
      onNotify('已添加垫付账单');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '添加账单失败', true);
    }
  };

  const handleDeleteExpense = async (expId: string) => {
    try {
      await apiRequest(`/api/circles/${circleId}/expenses/${expId}`, {
        method: 'DELETE',
      });
      onNotify('账单记录已删除');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除账单失败', true);
    }
  };

  const handleSettlementStatus = async (
    fromUid: string,
    toUid: string,
    amountCents: number,
    nextStatus: SettlementStatus
  ) => {
    try {
      await apiRequest(`/api/circles/${circleId}/settlements`, {
        method: 'POST',
        body: JSON.stringify({
          eventId: event.id,
          occurrenceKey: effectiveOcc,
          fromMemberId: fromUid,
          toMemberId: toUid,
          amountCents,
          nextStatus,
        }),
      });
      onNotify(nextStatus === 'confirmed' ? '已确认收到结清款' : nextStatus === 'sent' ? '已标记为已转出' : '已重置状态');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '结算状态更新失败', true);
    }
  };

  // ---- Comments ----
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    if (event.status === 'archived') {
      onNotify('活动已归档，恢复后可发表评论', true);
      return;
    }
    const colPath = `circles/${circleId}/comments`;
    try {
      await addDoc(collection(db, colPath), {
        circleId,
        eventId: event.id,
        occurrenceKey: effectiveOcc,
        authorId: currentUid,
        content: commentText.trim().slice(0, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCommentText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, colPath);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    const path = `circles/${circleId}/comments/${commentId}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  // Summary counts for RSVP tab
  const goingRsvps = scopedRsvps.filter((r) => r.response === 'going');
  const maybeRsvps = scopedRsvps.filter((r) => r.response === 'maybe');
  const cantRsvps = scopedRsvps.filter((r) => r.response === 'cant');
  const goingHeadcount = goingRsvps.reduce((s, r) => s + 1 + (r.plusOnes || 0), 0);

  return (
    <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] flex justify-end">
      <div className="bg-[#FAF8F4] w-full max-w-2xl h-full shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-white border-b border-[#EFE9DF] px-4 sm:px-6 py-4 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${cat.bg} ${cat.text} ${cat.border}`}>
                  {cat.emoji} {cat.label}
                </span>
                {event.isPinned && (
                  <span className="px-2 py-0.5 rounded-full bg-[#2D2A26] text-white text-[11px] font-medium">置顶</span>
                )}
                {event.isLocked && (
                  <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] text-[11px] font-medium">🔒 已锁定</span>
                )}
                <span className="text-[11px] text-[#8E8273]">
                  {event.editPolicy === 'all_members' ? '全员可共编' : '仅发起人/管理员改核心'}
                </span>
              </div>
              <h2 className="font-extrabold text-lg sm:text-xl text-[#2D2A26] leading-snug">
                {event.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭详情"
              className="p-2 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="text-xs text-[#6B6155] space-y-1">
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#9B8E7E] shrink-0" />
              <span>{formatEventTimeSummary(event, effectiveOcc)}</span>
            </div>
            {event.location && (
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#9B8E7E] shrink-0" />
                <span>{event.location}</span>
              </div>
            )}
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[#5C5347]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] text-white shrink-0"
                  style={{ backgroundColor: creatorMember?.avatarColor || '#9B8E7E' }}
                >
                  {creatorMember?.avatarEmoji || '🙂'}
                </span>
                <span>
                  发起人：<strong className="font-semibold text-[#2D2A26]">{creatorName}</strong>
                  {createdFullText ? ` · 发起于 ${createdFullText}` : ''}
                </span>
              </span>
              {lastEditedText && (
                <span className="text-[#8E8273]">
                  ✏️ 最近由 {editorName} 编辑于 {lastEditedText}
                </span>
              )}
            </div>
          </div>

          {/* Prominent Unseen Edit Banner */}
          {unseenEdit && (
            <div className="rounded-2xl bg-[#FFFBEB] border border-[#F59E0B] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-[#92400E] leading-relaxed min-w-0">
                <div className="font-bold">
                  ⚠️ {myRsvp ? '你报名后，活动信息有更新' : '活动信息有更新'}（{editorName}
                  {lastEditedText ? ` · ${lastEditedText}` : ''}）
                </div>
                <div className="break-words">{event.lastEditSummary || '活动详情已修改，请留意最新安排'}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!isArchived && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('rsvp');
                      setIsEditingRsvp(true);
                      const editMs = event.lastEditedAt?.toMillis?.() || 0;
                      if (editMs > 0) onAckEdit(event.id, editMs);
                    }}
                    className="px-3 py-1.5 rounded-full bg-[#FF7340] text-white text-xs font-bold hover:bg-[#EB612E] cursor-pointer"
                  >
                    核对/更新报名
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const editMs = event.lastEditedAt?.toMillis?.() || 0;
                    if (editMs > 0) onAckEdit(event.id, editMs);
                    onNotify('已确认活动变更');
                  }}
                  className="px-3 py-1.5 rounded-full bg-white border border-[#F5D68B] text-[#92400E] text-xs font-semibold hover:bg-[#FEF3C7] cursor-pointer"
                >
                  我知道了
                </button>
              </div>
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 relative">
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowCopyMenu((v) => !v)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FF7340] text-white text-xs font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> 复制群聊摘要
              </button>
              {showCopyMenu && (
                <div className="absolute left-0 top-9 z-20 w-44 rounded-2xl bg-white shadow-xl border border-[#EAE2D6] p-1.5 space-y-1 text-xs">
                  <button type="button" onClick={() => handleCopySummary('full')} className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#FAF8F4] cursor-pointer">
                    📋 完整进度摘要
                  </button>
                  <button type="button" onClick={() => handleCopySummary('ping')} className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#FAF8F4] cursor-pointer">
                    📣 精简催报名文案
                  </button>
                  {modules.aaEnabled && (
                    <button type="button" onClick={() => handleCopySummary('aa')} className="w-full text-left px-3 py-2 rounded-xl hover:bg-[#FAF8F4] cursor-pointer">
                      ¥ AA 结算清单
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleExportIcs}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33] text-xs font-medium cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" /> 加到日历
            </button>

            {!isArchived && canCoEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33] text-xs font-medium cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" /> 编辑
              </button>
            )}

            {!isArchived && canManageLock && (
              <button
                type="button"
                onClick={toggleLock}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33] text-xs font-medium cursor-pointer"
              >
                {event.isLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                {event.isLocked ? '解锁' : '锁定'}
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={togglePin}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33] text-xs font-medium cursor-pointer"
              >
                <Pin className="w-3.5 h-3.5" /> {event.isPinned ? '取消置顶' : '置顶'}
              </button>
            )}

            {canManageLock && (
              <>
                <button
                  type="button"
                  onClick={toggleArchive}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#6B6155] text-xs cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" /> {event.status === 'archived' ? '恢复' : '归档'}
                </button>
                <button
                  type="button"
                  onClick={handleDeleteEvent}
                  aria-label="删除活动"
                  className="p-1.5 rounded-full text-[#A69A8B] hover:text-[#D14343] hover:bg-[#FEE2E2]/60 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto custom-scroll p-4 sm:p-6 space-y-4">
          {event.status === 'archived' && (
            <div className="rounded-2xl bg-[#F3EFE8] border border-[#DFD6C7] px-3.5 py-2.5 text-xs text-[#6B6155] flex items-center gap-2">
              <Archive className="w-4 h-4 shrink-0 text-[#8E8273]" />
              <span>该活动已归档，当前处于只读状态（不能再提交投票、报名、拼车、物资或评论）。</span>
            </div>
          )}

          {event.description && (
            <div className="scrapbook-card rounded-2xl p-3.5 text-sm text-[#4A4239] whitespace-pre-wrap leading-relaxed">
              {event.description}
            </div>
          )}

          {/* Recurring Occurrence Selector */}
          {event.timeMode === 'recurring' && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-xs font-semibold text-[#7D7162] shrink-0">切换期次：</span>
              {occurrences.map((occ) => (
                <button
                  key={occ}
                  type="button"
                  onClick={() => setOccurrenceKey(occ)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                    effectiveOcc === occ
                      ? 'bg-[#6A3EC8] border-[#6A3EC8] text-white'
                      : 'bg-white border-[#E5DDD0] text-[#5C5347]'
                  }`}
                >
                  {formatShortDate(occ)}
                </button>
              ))}
            </div>
          )}

          {/* Polling Section */}
          {event.timeMode === 'polling' && (
            <div className="scrapbook-card rounded-3xl p-4 space-y-3 bg-[#F8FCFF] border-[#CBE4FA]">
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold text-[#1D6FA5] flex items-center gap-1.5">
                  <Vote className="w-4 h-4" /> 凑时间投票（勾选你有空的候选日）
                </div>
                {event.selectedSlotId && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#ECF8F3] text-[#1E7A5B]">
                    已敲定日期
                  </span>
                )}
              </div>
              <div className="space-y-2">
                {event.candidateSlots.map((slot) => {
                  const voters = scopedVotes.filter((v) => v.slotIds.includes(slot.id));
                  const picked = (myVote?.slotIds || []).includes(slot.id);
                  const freeCount = new Set(
                    availabilities
                      .filter((a) => doesAvailabilityMatchDate(a, slot.date))
                      .map((a) => a.memberId)
                  ).size;
                  const isWinner = event.selectedSlotId === slot.id;
                  const isFocused = !isWinner && focusSlotId === slot.id;

                  return (
                    <div
                      key={slot.id}
                      className={`rounded-2xl p-3 border transition ${
                        isWinner
                          ? 'bg-[#ECF8F3] border-[#69C8A0]'
                          : isFocused
                          ? 'bg-white border-[#1D6FA5] ring-2 ring-[#1D6FA5]/20'
                          : 'bg-white border-[#DCEBF7]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <button
                          type="button"
                          disabled={event.isLocked || event.status === 'archived'}
                          onClick={() => toggleVoteSlot(slot.id)}
                          className="flex items-center gap-2 text-left cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                              picked
                                ? 'bg-[#1D6FA5] border-[#1D6FA5] text-white'
                                : 'bg-white border-[#C8D8E6]'
                            }`}
                          >
                            {picked && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <div>
                            <div className="text-xs font-bold text-[#2D2A26]">
                              {slot.label || formatShortDate(slot.date)}
                            </div>
                            <div className="text-[11px] text-[#756A5D]">
                              {slot.date} {slot.startTime}-{slot.endTime} · 日历上有 {freeCount} 人休假有空
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-[#1D6FA5]">{voters.length} 票</span>
                          {canManageLock && !event.isLocked && !isArchived && (
                            <button
                              type="button"
                              onClick={() => finalizePollingSlot(slot.id)}
                              className="px-2.5 py-1 rounded-full bg-[#1E7A5B] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              敲定锁定
                            </button>
                          )}
                        </div>
                      </div>
                      {voters.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {voters.map((v) => (
                            <span
                              key={v.id}
                              className="text-[10px] px-2 py-0.5 rounded-full bg-[#E9F5FE] text-[#1D6FA5]"
                            >
                              {membersById[v.memberId]?.nickname || '朋友'}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Dynamic Module Tabs + "+ 模块" Quick Toggle */}
          <div className="relative">
            <div className="flex items-center gap-1.5 overflow-x-auto bg-[#EFEAE0] p-1 rounded-2xl text-xs font-semibold">
              {[
                { id: 'rsvp' as const, label: `报名 (${goingHeadcount})`, Icon: Users, show: true },
                { id: 'chat' as const, label: `评论动态 (${scopedComments.length})`, Icon: MessageCircle, show: true },
                { id: 'carpool' as const, label: `拼车 (${scopedCarpools.length})`, Icon: CarFront, show: modules.carpoolEnabled },
                { id: 'checklist' as const, label: `物资 (${scopedChecklist.length})`, Icon: CheckSquare, show: modules.checklistEnabled },
                { id: 'aa' as const, label: 'AA账单', Icon: ReceiptText, show: modules.aaEnabled },
              ]
                .filter((t) => t.show)
                .map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      setShowModuleMenu(false);
                    }}
                    className={`shrink-0 flex items-center gap-1 px-3 py-2 rounded-xl transition cursor-pointer ${
                      activeTab === id ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#7A6F62]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" /> {label}
                  </button>
                ))}

              {(canCoEdit || canEnableAaOnly) && (
                <button
                  type="button"
                  onClick={() => setShowModuleMenu((v) => !v)}
                  className="shrink-0 ml-auto inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-dashed border-[#CBBFAF] text-[#5C5347] hover:bg-white/70 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> 模块
                </button>
              )}
            </div>

            {showModuleMenu && (canCoEdit || canEnableAaOnly) && (
              <div className="absolute right-0 top-12 z-30 w-60 rounded-2xl bg-white shadow-xl border border-[#EAE2D6] p-2 space-y-1 text-xs">
                <div className="px-2.5 py-1 text-[11px] font-semibold text-[#7D7162]">
                  {canCoEdit ? '按需开启或隐藏可选栏目' : '本场未锁账单，可开启 AA 记账'}
                </div>
                {canCoEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleModule('carpoolEnabled')}
                      className="w-full px-2.5 py-2 rounded-xl hover:bg-[#FAF8F4] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-semibold text-[#2D2A26]">🚗 顺路拼车</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          modules.carpoolEnabled ? 'bg-[#ECF8F3] text-[#1E7A5B]' : 'bg-[#F3EFE8] text-[#7D7162]'
                        }`}
                      >
                        {modules.carpoolEnabled ? '已开启' : '点击开启'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleModule('checklistEnabled')}
                      className="w-full px-2.5 py-2 rounded-xl hover:bg-[#FAF8F4] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-semibold text-[#2D2A26]">🎒 物资分工</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          modules.checklistEnabled ? 'bg-[#ECF8F3] text-[#1E7A5B]' : 'bg-[#F3EFE8] text-[#7D7162]'
                        }`}
                      >
                        {modules.checklistEnabled ? '已开启' : '点击开启'}
                      </span>
                    </button>
                  </>
                )}
                {(canCoEdit || canEnableAaOnly) && (
                  <button
                    type="button"
                    disabled={
                      (canCoEdit && event.aaLocked && !isAdmin) ||
                      (modules.aaEnabled && eventExpensesCount > 0)
                    }
                    onClick={() => handleToggleModule('aaEnabled')}
                    className="w-full px-2.5 py-2 rounded-xl hover:bg-[#FAF8F4] flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <span className="font-semibold text-[#2D2A26]">🧾 AA 账单</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        modules.aaEnabled ? 'bg-[#ECF8F3] text-[#1E7A5B]' : 'bg-[#F3EFE8] text-[#7D7162]'
                      }`}
                    >
                      {modules.aaEnabled && eventExpensesCount > 0
                        ? '已有账单'
                        : canCoEdit && event.aaLocked && !isAdmin
                        ? '已锁定'
                        : modules.aaEnabled
                        ? '已开启'
                        : '点击开启'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* TAB 1: RSVP (Collapsible My Status Bar + Front-loaded Attendees & Inline Comments/Logs) */}
          {activeTab === 'rsvp' && (
            <div className="space-y-4">
              {myRsvp && !isEditingRsvp ? (
                <div
                  className={`rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-2.5 flex-wrap ${
                    myRsvp.response === 'going'
                      ? 'bg-[#ECF8F3] border-[#69C8A0] text-[#166047]'
                      : myRsvp.response === 'maybe'
                      ? 'bg-[#FEF6E4] border-[#ECC774] text-[#8F5910]'
                      : 'bg-[#F3EFE8] border-[#D3CABC] text-[#5C5347]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 text-xs flex-wrap">
                    <span className="font-bold shrink-0">
                      {myRsvp.response === 'going'
                        ? '🙋 我已报：参加'
                        : myRsvp.response === 'maybe'
                        ? '🤔 我已报：待定'
                        : '😢 我已报：暂不去'}
                    </span>
                    <span className="opacity-90 truncate">
                      {[
                        myRsvp.response !== 'cant' && myRsvp.arrivalMode === 'full' ? '全程' : '',
                        myRsvp.response !== 'cant' && (myRsvp.arrivalMode === 'late' || myRsvp.arrivalMode === 'both')
                          ? `约${myRsvp.lateTime || ''}到`
                          : '',
                        myRsvp.response !== 'cant' && (myRsvp.arrivalMode === 'early_leave' || myRsvp.arrivalMode === 'both')
                          ? `约${myRsvp.leaveTime || ''}走`
                          : '',
                        myRsvp.response !== 'cant' && myRsvp.plusOnes > 0 ? `+${myRsvp.plusOnes}人` : '',
                        myRsvp.note ? `“${myRsvp.note}”` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isArchived}
                    onClick={() => setIsEditingRsvp(true)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FF7340] text-white text-xs font-bold hover:bg-[#EB612E] shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    ✏️ 更新报名
                  </button>
                </div>
              ) : (
                <div className="scrapbook-card rounded-3xl p-4 space-y-3 ring-1 ring-[#F7C5A8]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-bold text-[#2D2A26]">
                      {myRsvp ? '更新我的报名与到离时间' : '我的报名与到离时间'}
                    </div>
                    {myRsvp ? (
                      <button
                        type="button"
                        onClick={() => setIsEditingRsvp(false)}
                        className="text-xs text-[#7D7162] hover:text-[#2D2A26] px-2 py-1 rounded-lg hover:bg-[#F3EFE8] cursor-pointer"
                      >
                        收起取消
                      </button>
                    ) : (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FFF0E8] text-[#C8532B] font-semibold">
                        提交后自动折叠
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        ['going', '🙋 参加', 'bg-[#ECF8F3] border-[#69C8A0] text-[#166047]'],
                        ['maybe', '🤔 待定', 'bg-[#FEF6E4] border-[#ECC774] text-[#8F5910]'],
                        ['cant', '😢 不去', 'bg-[#F3EFE8] border-[#D3CABC] text-[#6B6155]'],
                      ] as const
                    ).map(([val, label, cls]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setRsvpResp(val)}
                        className={`py-2.5 rounded-2xl text-xs font-bold border transition cursor-pointer ${
                          rsvpResp === val ? `${cls} ring-1 ring-current` : 'bg-[#FAF8F4] border-[#EDE6DA] text-[#7D7162]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {rsvpResp !== 'cant' && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {(
                          [
                            ['full', '全程在'],
                            ['late', '会晚到'],
                            ['early_leave', '提前走'],
                            ['both', '晚到+早走'],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setArrivalMode(mode)}
                            className={`py-2 rounded-xl text-xs font-medium border cursor-pointer ${
                              arrivalMode === mode
                                ? 'bg-[#FFF0E8] border-[#FF7340] text-[#C8532B]'
                                : 'bg-[#FAF8F4] border-[#EDE6DA] text-[#6B6155]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {(arrivalMode === 'late' || arrivalMode === 'both') && (
                          <label className="block">
                            <span className="text-[11px] text-[#7D7162]">预计到达</span>
                            <input
                              type="time"
                              value={lateTime}
                              onChange={(e) => setLateTime(e.target.value)}
                              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                            />
                          </label>
                        )}
                        {(arrivalMode === 'early_leave' || arrivalMode === 'both') && (
                          <label className="block">
                            <span className="text-[11px] text-[#7D7162]">预计离开</span>
                            <input
                              type="time"
                              value={leaveTime}
                              onChange={(e) => setLeaveTime(e.target.value)}
                              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                            />
                          </label>
                        )}
                        <label className="block">
                          <span className="text-[11px] text-[#7D7162]">带家属/朋友 (+N)</span>
                          <input
                            type="number"
                            min={0}
                            max={10}
                            value={plusOnes}
                            onChange={(e) => setPlusOnes(Number(e.target.value))}
                            className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      </div>
                    </>
                  )}

                  <input
                    type="text"
                    maxLength={200}
                    value={rsvpNote}
                    onChange={(e) => setRsvpNote(e.target.value)}
                    placeholder="一句话备注（例如：不吃香菜 / 晚点带冰块过来）"
                    className="w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                  />

                  <button
                    type="button"
                    onClick={handleSaveRsvp}
                    disabled={savingRsvp || event.status === 'archived'}
                    className="w-full py-2.5 rounded-2xl bg-[#FF7340] text-white text-xs font-bold hover:bg-[#EB612E] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {event.status === 'archived' ? '活动已归档（只读）' : savingRsvp ? '保存中...' : myRsvp ? '保存并收起' : '提交报名（保存后折叠）'}
                  </button>
                </div>
              )}

              {/* Front-loaded Compact Attendees List */}
              <div className="scrapbook-card rounded-3xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#2D2A26]">
                    报名名单（{goingHeadcount} 参加 · {maybeRsvps.length} 待定 · {cantRsvps.length} 不去）
                  </span>
                </div>
                {scopedRsvps.length === 0 ? (
                  <p className="text-xs text-[#8E8273] text-center py-3">还没有人报名，快来抢沙发～</p>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-2">
                    {[...goingRsvps, ...maybeRsvps, ...cantRsvps].map((r) => {
                      const m = membersById[r.memberId];
                      return (
                        <div key={r.id} className="flex items-start justify-between gap-2 rounded-2xl bg-[#FAF8F4] px-3 py-2 border border-[#EFE9DF]">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className="w-7 h-7 rounded-full flex items-center justify-center text-sm text-white shrink-0"
                              style={{ backgroundColor: m?.avatarColor || '#FF8A65' }}
                            >
                              {m?.avatarEmoji || '🙂'}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap text-xs">
                                <span className="font-bold text-[#2D2A26]">
                                  {m?.nickname || '朋友'}
                                  {r.memberId === currentUid ? '（我）' : ''}
                                </span>
                                {r.plusOnes > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#FFF0E8] text-[#C8532B] text-[10px] font-bold">
                                    +{r.plusOnes}
                                  </span>
                                )}
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                    r.response === 'going'
                                      ? 'bg-[#E5F7EF] text-[#1E7A5B]'
                                      : r.response === 'maybe'
                                      ? 'bg-[#FEF6E4] text-[#9C6112]'
                                      : 'bg-[#ECE7DF] text-[#7D7162]'
                                  }`}
                                >
                                  {r.response === 'going' ? '参加' : r.response === 'maybe' ? '待定' : '不去'}
                                </span>
                                {r.response !== 'cant' && r.arrivalMode !== 'full' && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-[#E5DDD0] text-[#5C5347]">
                                    {(r.arrivalMode === 'late' || r.arrivalMode === 'both') ? `约${r.lateTime || ''}到 ` : ''}
                                    {(r.arrivalMode === 'early_leave' || r.arrivalMode === 'both') ? `约${r.leaveTime || ''}走` : ''}
                                  </span>
                                )}
                              </div>
                              {r.note && <p className="text-[11px] text-[#6B6155] mt-0.5 break-words">{r.note}</p>}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Front-loaded Inline Comments & Activity Stream */}
              <div className="scrapbook-card rounded-3xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#2D2A26]">
                    评论与共编动态（{scopedComments.length} 条评论 · {scopedLogs.length} 条动态）
                  </span>
                  {(scopedComments.length > 4 || scopedLogs.length > 5) && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('chat')}
                      className="text-xs font-semibold text-[#FF7340] hover:underline cursor-pointer shrink-0"
                    >
                      查看全部 →
                    </button>
                  )}
                </div>

                <form onSubmit={handleAddComment} className="flex gap-2">
                  <input
                    type="text"
                    maxLength={1000}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="补充留言、提醒晚到路线或聊聊想法～"
                    className="flex-1 min-w-0 rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={!commentText.trim() || event.status === 'archived'}
                    className="px-3.5 py-2 rounded-xl bg-[#2D2A26] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed shrink-0 cursor-pointer"
                  >
                    发送
                  </button>
                </form>

                {scopedComments.length > 0 && (
                  <div className="space-y-2">
                    {scopedComments.slice(-4).map((c) => {
                      const author = membersById[c.authorId];
                      return (
                        <div key={c.id} className="rounded-2xl bg-[#FAF8F4] border border-[#EFE9DF] px-3 py-2 flex items-start gap-2.5 text-xs">
                          <span
                            className="w-6 h-6 rounded-full flex items-center justify-center text-xs text-white shrink-0"
                            style={{ backgroundColor: author?.avatarColor || '#9575CD' }}
                          >
                            {author?.avatarEmoji || '💬'}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#2D2A26]">{author?.nickname || '朋友'}</span>
                              <span className="text-[11px] text-[#8E8273] shrink-0">
                                {c.createdAt?.toDate ? c.createdAt.toDate().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                              </span>
                            </div>
                            <p className="text-[#4A4239] mt-0.5 whitespace-pre-wrap break-words">{c.content}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {scopedLogs.length > 0 && (
                  <div className="pt-2 border-t border-dashed border-[#EFE7DB] space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#7D7162]">最近动态留痕</div>
                    <div className="space-y-1.5 text-[11px]">
                      {scopedLogs.slice(0, 5).map((log) => {
                        const isEditLog =
                          log.actionType === 'event_updated' ||
                          log.actionType === 'event_locked' ||
                          log.actionType === 'event_lock';
                        return (
                          <div
                            key={log.id}
                            className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                              isEditLog
                                ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
                                : 'bg-[#FAF8F4] border-[#EFE9DF] text-[#6B6155]'
                            }`}
                          >
                            <span className="min-w-0">
                              {isEditLog && (
                                <span className="inline-block px-1.5 py-0.5 mr-1 rounded bg-[#F59E0B] text-white font-bold text-[10px]">
                                  ✏️ 活动编辑
                                </span>
                              )}
                              <strong className="font-semibold mr-1">
                                [{membersById[log.actorMemberId]?.nickname || '成员'}]
                              </strong>
                              {log.summary}
                            </span>
                            <span className="opacity-75 shrink-0">
                              {log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Carpool */}
          {activeTab === 'carpool' && (
            <div className="space-y-4">
              <form onSubmit={handleAddCarpool} className="scrapbook-card rounded-3xl p-4 space-y-3">
                <div className="grid grid-cols-2 gap-2 bg-[#F5F1E9] p-1 rounded-2xl text-xs">
                  <button
                    type="button"
                    onClick={() => setCarType('offer')}
                    className={`py-2 rounded-xl font-semibold cursor-pointer ${
                      carType === 'offer' ? 'bg-white text-[#1D6FA5] shadow-xs' : 'text-[#847869]'
                    }`}
                  >
                    🚗 我开车提供空位
                  </button>
                  <button
                    type="button"
                    onClick={() => setCarType('request')}
                    className={`py-2 rounded-xl font-semibold cursor-pointer ${
                      carType === 'request' ? 'bg-white text-[#C8532B] shadow-xs' : 'text-[#847869]'
                    }`}
                  >
                    🙋 我求顺路捎带
                  </button>
                </div>

                <input
                  type="text"
                  required
                  maxLength={200}
                  value={routeInfo}
                  onChange={(e) => setRouteInfo(e.target.value)}
                  placeholder={carType === 'offer' ? '出发地及途经点（如：世纪大道 → 沿途可接）' : '期望上车位置（如：静安寺地铁站）'}
                  className="w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                />

                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    maxLength={40}
                    value={departTime}
                    onChange={(e) => setDepartTime(e.target.value)}
                    placeholder="出发时间（如：17:15）"
                    className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                  />
                  {carType === 'offer' && (
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={totalSeats}
                      onChange={(e) => setTotalSeats(Number(e.target.value))}
                      placeholder="空余座位数"
                      className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                    />
                  )}
                </div>

                <input
                  type="text"
                  maxLength={200}
                  value={carNote}
                  onChange={(e) => setCarNote(e.target.value)}
                  placeholder="备注（如：后备箱可放雪板 / 需均摊油费）"
                  className="w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                />

                <button
                  type="submit"
                  disabled={event.status === 'archived'}
                  className="w-full py-2.5 rounded-2xl bg-[#1D6FA5] text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {event.status === 'archived' ? '活动已归档（只读）' : '发布拼车信息'}
                </button>
              </form>

              <div className="space-y-2.5">
                {scopedCarpools.length === 0 ? (
                  <div className="scrapbook-card rounded-2xl p-5 text-center text-xs text-[#8E8273]">
                    暂无顺路拼车信息，开车的朋友可以发个车位帮大家省心～
                  </div>
                ) : (
                  scopedCarpools.map((c) => {
                    const driver = membersById[c.driverId];
                    const used = c.passengers.reduce((s, p) => s + (p.seats || 1), 0);
                    const left = Math.max(0, c.totalSeats - used);
                    const iJoined = c.passengers.some((p) => p.memberId === currentUid);
                    const canDelete = isAdmin || (!isArchived && c.driverId === currentUid && c.passengers.length === 0);

                    return (
                      <div key={c.id} className="scrapbook-card rounded-2xl p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  c.type === 'offer'
                                    ? 'bg-[#E9F5FE] text-[#1D6FA5]'
                                    : 'bg-[#FFF0E8] text-[#C8532B]'
                                }`}
                              >
                                {c.type === 'offer' ? `车主余 ${left}/${c.totalSeats} 位` : '求顺路捎带'}
                              </span>
                              <span className="text-xs font-bold text-[#2D2A26]">{driver?.nickname || '朋友'}</span>
                              {c.departTime && <span className="text-[11px] text-[#7D7162]">· {c.departTime}</span>}
                            </div>
                            <div className="text-xs text-[#3F3A33] font-medium">{c.routeInfo}</div>
                            {c.note && <div className="text-[11px] text-[#7D7162]">{c.note}</div>}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.type === 'offer' && c.driverId !== currentUid && (
                              <button
                                type="button"
                                disabled={seatBusy === c.id || (!iJoined && left <= 0) || (isArchived && !isAdmin)}
                                onClick={() => handleSeatAction(c.id, iJoined ? 'leave' : 'join')}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                  iJoined
                                    ? 'bg-[#F3EFE8] text-[#5C5347]'
                                    : 'bg-[#1D6FA5] text-white'
                                }`}
                              >
                                {iJoined ? '取消占座' : left > 0 ? '我要占座' : '已满'}
                              </button>
                            )}
                            {c.type === 'request' && c.driverId !== currentUid && (
                              <button
                                type="button"
                                disabled={seatBusy === c.id || (isArchived && !isAdmin)}
                                onClick={() => handleSeatAction(c.id, iJoined ? 'unclaim' : 'claim')}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                  iJoined ? 'bg-[#F3EFE8] text-[#5C5347]' : 'bg-[#FF7340] text-white'
                                }`}
                              >
                                {iJoined ? '取消接单' : '我可以顺路接'}
                              </button>
                            )}
                            {!isArchived && !isAdmin && c.driverId === currentUid && c.passengers.length > 0 && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F3EFE8] text-[#8E8273]">
                                已有占座
                              </span>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteCarpool(c.id)}
                                className="p-1.5 text-[#A69A8B] hover:text-[#D14343] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {c.passengers.length > 0 && (
                          <div className="pt-2 border-t border-dashed border-[#EFE9DF] flex flex-wrap gap-1.5 text-[11px]">
                            <span className="text-[#8E8273]">
                              {c.type === 'offer' ? '已占座：' : '认领车主：'}
                            </span>
                            {c.passengers.map((p) => (
                              <span key={p.memberId} className="px-2 py-0.5 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[#3F3A33]">
                                {membersById[p.memberId]?.nickname || '朋友'}
                                {c.type === 'offer' && p.seats > 1 ? `(${p.seats}座)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Checklist */}
          {activeTab === 'checklist' && (
            <div className="space-y-4">
              <form onSubmit={handleAddChecklist} className="scrapbook-card rounded-3xl p-4 flex flex-col sm:flex-row gap-2">
                <select
                  value={newItemCat}
                  onChange={(e) => setNewItemCat(e.target.value as ChecklistCategory)}
                  className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2.5 py-2 text-xs shrink-0"
                >
                  {(Object.keys(CHECKLIST_CATEGORY_META) as ChecklistCategory[]).map((k) => (
                    <option key={k} value={k}>
                      {CHECKLIST_CATEGORY_META[k].emoji} {CHECKLIST_CATEGORY_META[k].label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={newItemTitle}
                  onChange={(e) => setNewItemTitle(e.target.value)}
                  placeholder="补充待带物资或分工（如：德州扑克 / 纸杯 / 订票）"
                  className="flex-1 rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={event.status === 'archived'}
                  className="inline-flex items-center justify-center gap-1 px-4 py-2 rounded-xl bg-[#6A3EC8] text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加
                </button>
              </form>

              <div className="space-y-2">
                {scopedChecklist.length === 0 ? (
                  <div className="scrapbook-card rounded-2xl p-5 text-center text-xs text-[#8E8273]">
                    清单还是空的，把要带的零食、桌游或待办事项加进来吧～
                  </div>
                ) : (
                  scopedChecklist.map((item) => {
                    const meta = CHECKLIST_CATEGORY_META[item.category] || CHECKLIST_CATEGORY_META.other;
                    const isMine = item.ownerMemberId === currentUid;
                    const canToggleDone = isMine || !item.ownerMemberId || isAdmin;
                    const canClaim = !item.ownerMemberId || isMine || isAdmin;
                    const canDelete = isAdmin || (!isArchived && item.createdBy === currentUid && (!item.ownerMemberId || isMine));

                    return (
                      <div
                        key={item.id}
                        className="scrapbook-card rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            disabled={!canToggleDone || (event.status === 'archived' && !isAdmin)}
                            onClick={() => handleToggleChecklistDone(item)}
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                              item.isDone
                                ? 'bg-[#1E7A5B] border-[#1E7A5B] text-white'
                                : 'bg-white border-[#D6CCBD]'
                            }`}
                          >
                            {item.isDone && <Check className="w-3.5 h-3.5" />}
                          </button>
                          <div className="min-w-0">
                            <div className={`text-xs font-semibold truncate ${item.isDone ? 'line-through text-[#9B8E7E]' : 'text-[#2D2A26]'}`}>
                              {meta.emoji} {item.title}
                            </div>
                            <div className="text-[11px] text-[#8E8273]">
                              {item.ownerMemberId
                                ? `认领人：${membersById[item.ownerMemberId]?.nickname || '朋友'}`
                                : '等待认领'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {canClaim && (
                            <button
                              type="button"
                              disabled={event.status === 'archived' && !isAdmin}
                              onClick={() => handleClaimChecklist(item)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                item.ownerMemberId
                                  ? 'bg-[#F3EFE8] text-[#5C5347]'
                                  : 'bg-[#F2ECFE] text-[#6A3EC8]'
                              }`}
                            >
                              {item.ownerMemberId ? (isMine ? '放弃' : '释放') : '我来带'}
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteChecklist(item.id)}
                              className="p-1 text-[#A69A8B] hover:text-[#D14343] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 4: AA Expense & Settlement */}
          {activeTab === 'aa' && (
            <div className="space-y-4">
              {!event.aaEnabled && scopedExpenses.length === 0 ? (
                <div className="scrapbook-card rounded-3xl p-6 text-center space-y-3">
                  <div className="text-3xl">🧾</div>
                  <div className="font-bold text-sm text-[#2D2A26]">本场活动暂未开启 AA 记账</div>
                  <p className="text-xs text-[#8E8273]">
                    线上打游戏等零花费活动默认保持清爽；如果涉及民宿、雪票、聚餐或油费，可一键开启自动算账。
                  </p>
                  {!isArchived && (!event.aaLocked || isAdmin) ? (
                    <button
                      type="button"
                      onClick={handleEnableAa}
                      className="px-5 py-2 rounded-full bg-[#FF7340] text-white text-xs font-bold cursor-pointer"
                    >
                      开启 AA 账单记账
                    </button>
                  ) : (
                    <p className="text-[11px] text-[#92400E] bg-[#FEF3C7] inline-block px-3 py-1 rounded-full">
                      {isArchived ? '活动已归档，恢复后可开启记账' : '账单设置已锁定，如需开启请联系发起人或管理员'}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {!event.aaEnabled && scopedExpenses.length > 0 && (
                    <div className="rounded-2xl bg-[#FFFBEB] border border-[#F59E0B] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs text-[#92400E]">
                      <span>当前已隐藏新增 AA 记账，以下为历史账单与待结清方案（只读）。</span>
                      {!isArchived && (!event.aaLocked || isAdmin) && (
                        <button
                          type="button"
                          onClick={handleEnableAa}
                          className="px-3 py-1 rounded-full bg-[#FF7340] text-white text-[11px] font-bold cursor-pointer shrink-0"
                        >
                          重新开启 AA 记账
                        </button>
                      )}
                    </div>
                  )}

                  {/* Totals Header */}
                  <div className="scrapbook-card rounded-3xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-bold text-[#2D2A26]">
                        AA 账单汇总 {event.aaLocked && <span className="text-xs text-[#92400E] ml-1">🔒 已锁定</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopySummary('aa')}
                          className="text-xs font-semibold text-[#C8532B] hover:underline cursor-pointer"
                        >
                          复制结算单
                        </button>
                        {!isArchived && canManageLock && (
                          <button
                            type="button"
                            onClick={handleToggleAaLock}
                            className="px-2.5 py-1 rounded-full bg-[#FAF8F4] border border-[#E5DDD0] text-[11px] font-medium cursor-pointer"
                          >
                            {event.aaLocked ? '解锁账单' : '锁定账单'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-2xl bg-[#FFF6F0] p-2.5">
                        <div className="text-[10px] text-[#9E6B53]">总支出</div>
                        <div className="text-sm sm:text-base font-extrabold text-[#C8532B]">
                          {formatYuan(aaResult.totalCents)}
                        </div>
                      </div>
                      <div className="rounded-2xl bg-[#F4F0E8] p-2.5">
                        <div className="text-[10px] text-[#7D7162]">账单笔数</div>
                        <div className="text-sm sm:text-base font-extrabold text-[#2D2A26]">
                          {scopedExpenses.length} 笔
                        </div>
                      </div>
                      <div className="rounded-2xl bg-[#ECF8F3] p-2.5">
                        <div className="text-[10px] text-[#3B7D65]">最少转账</div>
                        <div className="text-sm sm:text-base font-extrabold text-[#1E7A5B]">
                          {aaResult.transfers.length} 笔
                        </div>
                      </div>
                    </div>

                    {/* Minimal Transfers */}
                    {aaResult.transfers.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <div className="text-xs font-semibold text-[#5C5347]">推荐结清方案：</div>
                        {aaResult.transfers.map((t) => {
                          const docId = `${event.id}_${effectiveOcc}_${t.fromMemberId}_${t.toMemberId}`;
                          const rec = scopedSettlements.find((s) => s.id === docId);
                          const status: SettlementStatus = rec?.status || 'pending';
                          return (
                            <div
                              key={docId}
                              className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF8F4] border border-[#EFE9DF] px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-bold text-[#2D2A26]">
                                  {membersById[t.fromMemberId]?.nickname || '朋友'}
                                </span>
                                <span className="text-[#8E8273] mx-1">→</span>
                                <span className="font-bold text-[#2D2A26]">
                                  {membersById[t.toMemberId]?.nickname || '朋友'}
                                </span>
                                <span className="ml-2 font-extrabold text-[#C8532B]">
                                  {formatYuan(rec && status !== 'pending' ? rec.amountCents : t.amountCents)}
                                </span>
                                {rec && status !== 'pending' && rec.amountCents !== t.amountCents && (
                                  <span className="ml-1.5 text-[10px] text-[#8E8273]">
                                    (当前重算 {formatYuan(t.amountCents)})
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                    status === 'confirmed'
                                      ? 'bg-[#E5F7EF] text-[#1E7A5B]'
                                      : status === 'sent'
                                      ? 'bg-[#FEF6E4] text-[#9C6112]'
                                      : 'bg-[#EFEAE0] text-[#7A6F62]'
                                  }`}
                                >
                                  {status === 'confirmed' ? '已结清' : status === 'sent' ? '已转出' : '待转账'}
                                </span>
                                {(t.fromMemberId === currentUid || isAdmin) && status === 'pending' && (!isArchived || isAdmin) && (event.aaEnabled || isAdmin) && (
                                  <button
                                    type="button"
                                    onClick={() => handleSettlementStatus(t.fromMemberId, t.toMemberId, t.amountCents, 'sent')}
                                    className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E5DDD0] cursor-pointer"
                                  >
                                    标记已转
                                  </button>
                                )}
                                {(t.toMemberId === currentUid || isAdmin) && status === 'sent' && (!isArchived || isAdmin) && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleSettlementStatus(t.fromMemberId, t.toMemberId, rec?.amountCents ?? t.amountCents, 'pending')}
                                      className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E5DDD0] text-[#6B6155] cursor-pointer"
                                    >
                                      退回重核
                                    </button>
                                    {(event.aaEnabled || isAdmin) && (
                                      <button
                                        type="button"
                                        onClick={() => handleSettlementStatus(t.fromMemberId, t.toMemberId, rec?.amountCents ?? t.amountCents, 'confirmed')}
                                        className="text-[10px] px-2 py-0.5 rounded-full bg-[#1E7A5B] text-white cursor-pointer"
                                      >
                                        确认收款
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Orphaned sent settlements after expense mutations */}
                    {(() => {
                      const activeIds = new Set(
                        aaResult.transfers.map((t) => `${event.id}_${effectiveOcc}_${t.fromMemberId}_${t.toMemberId}`)
                      );
                      const orphaned = scopedSettlements.filter(
                        (s) => s.status === 'sent' && !activeIds.has(s.id)
                      );
                      if (orphaned.length === 0) return null;
                      return (
                        <div className="space-y-1.5 pt-2 border-t border-dashed border-[#EFE7DB]">
                          <div className="text-xs font-semibold text-[#92400E]">账单变动后的待核销记录：</div>
                          {orphaned.map((rec) => (
                            <div
                              key={rec.id}
                              className="flex items-center justify-between gap-2 rounded-xl bg-[#FFFBEB] border border-[#FCD34D] px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-bold text-[#2D2A26]">
                                  {membersById[rec.fromMemberId]?.nickname || '朋友'}
                                </span>
                                <span className="text-[#8E8273] mx-1">→</span>
                                <span className="font-bold text-[#2D2A26]">
                                  {membersById[rec.toMemberId]?.nickname || '朋友'}
                                </span>
                                <span className="ml-2 font-extrabold text-[#92400E]">
                                  {formatYuan(rec.amountCents)}
                                </span>
                              </div>
                              {(rec.toMemberId === currentUid || isAdmin) && (!isArchived || isAdmin) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSettlementStatus(rec.fromMemberId, rec.toMemberId, rec.amountCents, 'pending')
                                  }
                                  className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E5DDD0] text-[#6B6155] cursor-pointer shrink-0"
                                >
                                  退回重核
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Add Expense Form */}
                  {((!isArchived && event.aaEnabled && !event.aaLocked) || isAdmin) && (
                    <form onSubmit={handleAddExpense} className="scrapbook-card rounded-3xl p-4 space-y-3">
                      <div className="text-xs font-bold text-[#2D2A26]">记一笔垫付支出</div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={expTitle}
                          onChange={(e) => setExpTitle(e.target.value)}
                          placeholder="项目如：火锅食材"
                          className="sm:col-span-2 rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={expYuan}
                          onChange={(e) => setExpYuan(e.target.value)}
                          placeholder="金额(¥)"
                          className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <select
                          value={expCategory}
                          onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                          className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2 py-2 text-xs"
                        >
                          {(Object.keys(EXPENSE_CATEGORY_META) as ExpenseCategory[]).map((k) => (
                            <option key={k} value={k}>
                              {EXPENSE_CATEGORY_META[k].emoji} {EXPENSE_CATEGORY_META[k].label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={expPayer}
                          onChange={(e) => setExpPayer(e.target.value)}
                          className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2 py-2 text-xs"
                        >
                          {activeMembers.map((m) => (
                            <option key={m.uid} value={m.uid}>
                              垫付：{m.nickname}
                            </option>
                          ))}
                        </select>
                        <select
                          value={splitMode}
                          onChange={(e) => setSplitMode(e.target.value as SplitMode)}
                          className="rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-2 py-2 text-xs"
                        >
                          <option value="all_weighted">全员含+N权重</option>
                          <option value="all_equal">全员按人头均摊</option>
                          <option value="custom">仅指定成员AA</option>
                        </select>
                      </div>

                      {splitMode === 'custom' && (
                        <div className="flex flex-wrap gap-1.5">
                          {activeMembers.map((m) => {
                            const selected = customSplitIds.includes(m.uid);
                            return (
                              <button
                                key={m.uid}
                                type="button"
                                onClick={() =>
                                  setCustomSplitIds((prev) =>
                                    prev.includes(m.uid)
                                      ? prev.filter((x) => x !== m.uid)
                                      : [...prev, m.uid]
                                  )
                                }
                                className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer ${
                                  selected
                                    ? 'bg-[#FFF0E8] border-[#FF7340] text-[#C8532B] font-semibold'
                                    : 'bg-[#FAF8F4] border-[#E5DDD0] text-[#6B6155]'
                                }`}
                              >
                                {m.nickname}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <button
                        type="submit"
                        className="w-full py-2 rounded-2xl bg-[#C8532B] text-white text-xs font-bold cursor-pointer"
                      >
                        添加垫付账单
                      </button>
                    </form>
                  )}

                  {/* Expense List */}
                  <div className="space-y-2">
                    {scopedExpenses.map((exp) => {
                      const em = EXPENSE_CATEGORY_META[exp.category] || EXPENSE_CATEGORY_META.other;
                      const canDel =
                        isAdmin ||
                        (!isArchived && !event.aaLocked && (exp.createdBy === currentUid || exp.payerMemberId === currentUid));
                      return (
                        <div
                          key={exp.id}
                          className="scrapbook-card rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#2D2A26] truncate">
                              {em.emoji} {exp.title}
                            </div>
                            <div className="text-[11px] text-[#8E8273]">
                              {membersById[exp.payerMemberId]?.nickname || '朋友'} 垫付 ·{' '}
                              {Object.keys(exp.splitWeights || {}).length} 人分摊
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-extrabold text-[#C8532B]">{formatYuan(exp.amountCents)}</span>
                            {canDel && (
                              <button
                                type="button"
                                onClick={() => handleDeleteExpense(exp.id)}
                                className="p-1 text-[#A69A8B] hover:text-[#D14343] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 5: Comments & Audit Logs */}
          {activeTab === 'chat' && (
            <div className="space-y-4">
              <form onSubmit={handleAddComment} className="scrapbook-card rounded-3xl p-4 space-y-2.5">
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="补充留言、提醒晚到路线或聊聊想法～"
                  className="w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || event.status === 'archived'}
                  className="px-4 py-2 rounded-full bg-[#2D2A26] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {event.status === 'archived' ? '活动已归档（只读）' : '发布评论'}
                </button>
              </form>

              <div className="space-y-2">
                {scopedComments.map((c) => {
                  const author = membersById[c.authorId];
                  const canDel = isAdmin || (!isArchived && c.authorId === currentUid);
                  return (
                    <div key={c.id} className="scrapbook-card rounded-2xl p-3 flex items-start justify-between gap-2 text-xs">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center text-sm text-white shrink-0"
                          style={{ backgroundColor: author?.avatarColor || '#9575CD' }}
                        >
                          {author?.avatarEmoji || '💬'}
                        </span>
                        <div className="min-w-0">
                          <div className="font-bold text-[#2D2A26]">{author?.nickname || '朋友'}</div>
                          <p className="text-[#4A4239] mt-0.5 whitespace-pre-wrap break-words">{c.content}</p>
                        </div>
                      </div>
                      {canDel && (
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(c.id)}
                          className="p-1 text-[#A69A8B] hover:text-[#D14343] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {scopedLogs.length > 0 && (
                <div className="pt-2 space-y-1.5">
                  <div className="text-xs font-bold text-[#8E8273]">共编动态留痕</div>
                  <div className="space-y-1.5 text-[11px]">
                    {scopedLogs.slice(0, 15).map((log) => {
                      const isEditLog =
                        log.actionType === 'event_updated' ||
                        log.actionType === 'event_locked' ||
                        log.actionType === 'event_lock';
                      return (
                        <div
                          key={log.id}
                          className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                            isEditLog
                              ? 'bg-[#FFFBEB] border-[#FCD34D] text-[#92400E]'
                              : 'bg-white/70 border-[#EDE6DA] text-[#6B6155]'
                          }`}
                        >
                          <span className="min-w-0">
                            {isEditLog && (
                              <span className="inline-block px-1.5 py-0.5 mr-1 rounded bg-[#F59E0B] text-white font-bold text-[10px]">
                                ✏️ 活动编辑
                              </span>
                            )}
                            <strong className="font-semibold mr-1">
                              [{membersById[log.actorMemberId]?.nickname || '成员'}]
                            </strong>
                            {log.summary}
                          </span>
                          <span className="opacity-75 shrink-0">
                            {log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
