import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AvailabilityDoc,
  CandidateSlot,
  EditPolicy,
  EventCategory,
  EventDoc,
  RecurrenceFreq,
  TimeMode,
} from '../types';
import { CATEGORY_DEFAULT_MODULES, CATEGORY_META, WEEKDAY_LABELS } from '../types';
import { addActivityLogToBatch } from '../utils/activityLog';
import {
  doesAvailabilityMatchDate,
  resolveEventModules,
  toDateKey,
  writeAckedEditMillis,
} from '../utils/icsAndSummary';

interface CreateEditEventModalProps {
  circleId: string;
  currentUid: string;
  isAdmin: boolean;
  editingEvent: EventDoc | null;
  prefillDate?: string | null;
  availabilities: AvailabilityDoc[];
  existingCounts?: { carpoolsCount: number; checklistCount: number; expensesCount: number };
  onClose: () => void;
}

const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

function areSlotsEqual(a: CandidateSlot[], b: CandidateSlot[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (s, i) =>
      s.id === b[i].id &&
      s.date === b[i].date &&
      s.startTime === b[i].startTime &&
      s.endTime === b[i].endTime &&
      s.label === b[i].label
  );
}

export function CreateEditEventModal({
  circleId,
  currentUid,
  isAdmin,
  editingEvent,
  prefillDate,
  availabilities,
  existingCounts,
  onClose,
}: CreateEditEventModalProps) {
  const defaultDate = prefillDate || toDateKey(new Date());
  const isEditing = Boolean(editingEvent);
  const canEditPolicy = !editingEvent || editingEvent.creatorId === currentUid || isAdmin;
  const coEditOnly = Boolean(editingEvent && !canEditPolicy);
  const hasExistingExpenses = (existingCounts?.expensesCount || 0) > 0;

  const initialModules = useMemo(
    () =>
      editingEvent
        ? resolveEventModules(
            editingEvent,
            existingCounts || { carpoolsCount: 0, checklistCount: 0, expensesCount: 0 }
          )
        : CATEGORY_DEFAULT_MODULES.dinner,
    [editingEvent, existingCounts]
  );

  const [title, setTitle] = useState(editingEvent?.title || '');
  const [category, setCategory] = useState<EventCategory>(editingEvent?.category || 'dinner');
  const [timeMode, setTimeMode] = useState<TimeMode>(editingEvent?.timeMode || 'single');
  const [startAt, setStartAt] = useState(editingEvent?.startAt || `${defaultDate}T18:00`);
  const [endAt, setEndAt] = useState(editingEvent?.endAt || `${defaultDate}T22:00`);
  const [recurrenceFreq, setRecurrenceFreq] = useState<RecurrenceFreq>(
    editingEvent?.recurrenceFreq === 'none' ? 'weekly' : editingEvent?.recurrenceFreq || 'weekly'
  );
  const [recurrenceWeekday, setRecurrenceWeekday] = useState<number>(
    editingEvent?.recurrenceWeekday ?? new Date(`${defaultDate}T00:00:00`).getDay()
  );
  const [recurrenceTime, setRecurrenceTime] = useState(editingEvent?.recurrenceTime || '20:30');
  const [recurrenceDurationMins, setRecurrenceDurationMins] = useState(
    editingEvent?.recurrenceDurationMins || 180
  );
  const [candidateSlots, setCandidateSlots] = useState<CandidateSlot[]>(
    editingEvent?.candidateSlots?.length
      ? editingEvent.candidateSlots
      : [
          { id: 'slot-1', date: defaultDate, startTime: '14:00', endTime: '20:00', label: `${defaultDate.slice(5)} 候选1` },
          { id: 'slot-2', date: defaultDate, startTime: '18:00', endTime: '22:00', label: `${defaultDate.slice(5)} 晚场` },
        ]
  );
  const [location, setLocation] = useState(editingEvent?.location || '');
  const [description, setDescription] = useState(editingEvent?.description || '');
  const [editPolicy, setEditPolicy] = useState<EditPolicy>(editingEvent?.editPolicy || 'all_members');
  const [carpoolEnabled, setCarpoolEnabled] = useState(initialModules.carpoolEnabled);
  const [checklistEnabled, setChecklistEnabled] = useState(initialModules.checklistEnabled);
  const [aaEnabled, setAaEnabled] = useState(initialModules.aaEnabled);
  const [modulesTouched, setModulesTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const countFreeOnDate = useMemo(() => {
    return (d: string) =>
      new Set(availabilities.filter((a) => doesAvailabilityMatchDate(a, d)).map((a) => a.memberId)).size;
  }, [availabilities]);

  const handleSelectCategory = (catKey: EventCategory) => {
    setCategory(catKey);
    if (!isEditing && !modulesTouched) {
      const preset = CATEGORY_DEFAULT_MODULES[catKey];
      setCarpoolEnabled(preset.carpoolEnabled);
      setChecklistEnabled(preset.checklistEnabled);
      setAaEnabled(preset.aaEnabled);
    }
  };

  const addCandidateSlot = () => {
    if (candidateSlots.length >= 6) return;
    const id = `slot-${Date.now()}`;
    setCandidateSlots((prev) => [
      ...prev,
      { id, date: defaultDate, startTime: '14:00', endTime: '20:00', label: '' },
    ]);
  };

  const updateSlot = (idx: number, patch: Partial<CandidateSlot>) => {
    setCandidateSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const removeSlot = (idx: number) => {
    if (candidateSlots.length <= 2) return;
    const target = candidateSlots[idx];
    if (coEditOnly && editingEvent?.selectedSlotId && target?.id === editingEvent.selectedSlotId) return;
    setCandidateSlots((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    if (editingEvent && editingEvent.status === 'archived' && !isAdmin) {
      onClose();
      return;
    }
    setSaving(true);

    const normalizedTitle = title.trim().slice(0, 80);
    const normalizedLocation = location.trim().slice(0, 160);
    const normalizedDesc = description.trim().slice(0, 2000);
    const normalizedDuration = Math.min(1440, Math.max(15, Math.round(recurrenceDurationMins)));
    const normalizedFreq = timeMode === 'recurring' ? recurrenceFreq : 'none';
    const normalizedRecurrenceTime = HH_MM_RE.test((recurrenceTime || '').slice(0, 5))
      ? recurrenceTime.slice(0, 5)
      : '20:30';
    const isPollingMode = timeMode === 'polling';
    const coEditPolling = Boolean(editingEvent && !canEditPolicy && editingEvent.timeMode === 'polling');

    const seenSlotIds = new Set<string>();
    const normalizedSlots = isPollingMode
      ? candidateSlots.map((s, i) => {
          let id = (s.id || '').trim();
          if (!id || seenSlotIds.has(id)) {
            id = `slot-${i + 1}-${Date.now()}`;
          }
          seenSlotIds.add(id);
          const rawStart = (s.startTime || '').slice(0, 5);
          const rawEnd = (s.endTime || '').slice(0, 5);
          const startTime = HH_MM_RE.test(rawStart) ? rawStart : '14:00';
          const endTime = HH_MM_RE.test(rawEnd) ? rawEnd : '20:00';
          return {
            id,
            date: s.date || defaultDate,
            startTime,
            endTime,
            label: (s.label || `${(s.date || defaultDate).slice(5)} ${startTime}`).trim().slice(0, 40),
          };
        })
      : [];

    const matchedSelectedSlot =
      isPollingMode && editingEvent?.selectedSlotId
        ? normalizedSlots.find((s) => s.id === editingEvent.selectedSlotId)
        : undefined;
    const normalizedSelectedSlotId = matchedSelectedSlot ? matchedSelectedSlot.id : '';
    const cleanStartInput = DATE_TIME_RE.test((startAt || '').slice(0, 16))
      ? startAt.slice(0, 16)
      : `${defaultDate}T18:00`;
    let cleanEndInput = DATE_TIME_RE.test((endAt || '').slice(0, 16))
      ? endAt.slice(0, 16)
      : '';
    if (timeMode === 'single' && cleanEndInput && cleanEndInput < cleanStartInput) {
      cleanEndInput = cleanStartInput;
    }
    const normalizedStartAt = matchedSelectedSlot
      ? `${matchedSelectedSlot.date}T${matchedSelectedSlot.startTime}`
      : isPollingMode
      ? ''
      : cleanStartInput;
    const normalizedEndAt = matchedSelectedSlot
      ? `${matchedSelectedSlot.date}T${matchedSelectedSlot.endTime}`
      : isPollingMode
      ? ''
      : cleanEndInput;

    try {
      if (editingEvent) {
        const refPath = `circles/${circleId}/events/${editingEvent.id}`;
        const canFullEdit = editingEvent.creatorId === currentUid || isAdmin;
        const canToggleAa = (!editingEvent.aaLocked || isAdmin) && !hasExistingExpenses;
        const effectiveAaEnabled = hasExistingExpenses
          ? true
          : !editingEvent.aaLocked || isAdmin
          ? aaEnabled
          : editingEvent.aaEnabled;
        const shouldWriteAa = (!editingEvent.aaLocked || isAdmin) && (hasExistingExpenses ? !editingEvent.aaEnabled : canToggleAa);

        const changedFields: string[] = [];
        if (normalizedTitle !== editingEvent.title) changedFields.push('标题');
        if (category !== editingEvent.category) changedFields.push('主题标签');
        if (canFullEdit) {
          const timeChanged =
            timeMode !== editingEvent.timeMode ||
            normalizedSelectedSlotId !== (editingEvent.selectedSlotId || '') ||
            normalizedStartAt !== (editingEvent.startAt || '') ||
            normalizedEndAt !== (editingEvent.endAt || '') ||
            normalizedFreq !== editingEvent.recurrenceFreq ||
            recurrenceWeekday !== editingEvent.recurrenceWeekday ||
            normalizedRecurrenceTime !== editingEvent.recurrenceTime ||
            normalizedDuration !== editingEvent.recurrenceDurationMins;
          if (timeChanged) changedFields.push('活动时间');
          if (editPolicy !== editingEvent.editPolicy) changedFields.push('共编权限');
        }
        const slotsChanged =
          (canFullEdit ? isPollingMode : coEditPolling && !editingEvent.selectedSlotId) &&
          !areSlotsEqual(normalizedSlots, editingEvent.candidateSlots || []);
        if (slotsChanged) changedFields.push('候选日期');
        if (normalizedLocation !== (editingEvent.location || '')) changedFields.push('集合地点');
        if (normalizedDesc !== (editingEvent.description || '')) changedFields.push('活动说明');
        const modulesChanged =
          carpoolEnabled !== editingEvent.carpoolEnabled ||
          checklistEnabled !== editingEvent.checklistEnabled ||
          ((!editingEvent.aaLocked || isAdmin) && effectiveAaEnabled !== editingEvent.aaEnabled);
        if (modulesChanged) {
          changedFields.push('筹备模块配置');
        }

        if (changedFields.length === 0) {
          onClose();
          return;
        }

        const lastEditSummary = `修改了 ${changedFields.join('、')}`.slice(0, 160);

        const payload = canFullEdit
          ? {
              title: normalizedTitle,
              category,
              timeMode,
              startAt: normalizedStartAt,
              endAt: normalizedEndAt,
              recurrenceFreq: normalizedFreq,
              recurrenceWeekday,
              recurrenceTime: normalizedRecurrenceTime,
              recurrenceDurationMins: normalizedDuration,
              candidateSlots: normalizedSlots,
              selectedSlotId: normalizedSelectedSlotId,
              location: normalizedLocation,
              description: normalizedDesc,
              editPolicy,
              carpoolEnabled,
              checklistEnabled,
              ...(shouldWriteAa && effectiveAaEnabled !== editingEvent.aaEnabled
                ? { aaEnabled: effectiveAaEnabled }
                : {}),
              lastEditedAt: serverTimestamp(),
              lastEditedBy: currentUid,
              lastEditSummary,
              updatedAt: serverTimestamp(),
            }
          : {
              title: normalizedTitle,
              category,
              location: normalizedLocation,
              description: normalizedDesc,
              ...(coEditPolling && !editingEvent.selectedSlotId && slotsChanged
                ? { candidateSlots: normalizedSlots }
                : {}),
              carpoolEnabled,
              checklistEnabled,
              ...(shouldWriteAa && effectiveAaEnabled !== editingEvent.aaEnabled
                ? { aaEnabled: effectiveAaEnabled }
                : {}),
              lastEditedAt: serverTimestamp(),
              lastEditedBy: currentUid,
              lastEditSummary,
              updatedAt: serverTimestamp(),
            };

        const batch = writeBatch(db);
        const logId = addActivityLogToBatch(batch, {
          circleId,
          actorMemberId: currentUid,
          actionType: 'event_updated',
          summary: lastEditSummary,
          eventId: editingEvent.id,
        });
        batch.update(doc(db, refPath), { ...payload, lastLogId: logId });
        await batch.commit();
        writeAckedEditMillis(currentUid, circleId, editingEvent.id, Date.now() + 60000);
      } else {
        const colPath = `circles/${circleId}/events`;
        const newEventRef = doc(collection(db, colPath));
        const batch = writeBatch(db);
        batch.set(newEventRef, {
          circleId,
          creatorId: currentUid,
          title: normalizedTitle,
          category,
          timeMode,
          startAt: normalizedStartAt,
          endAt: normalizedEndAt,
          recurrenceFreq: normalizedFreq,
          recurrenceWeekday,
          recurrenceTime: normalizedRecurrenceTime,
          recurrenceDurationMins: normalizedDuration,
          candidateSlots: normalizedSlots,
          selectedSlotId: '',
          location: normalizedLocation,
          description: normalizedDesc,
          editPolicy,
          isLocked: false,
          isPinned: false,
          carpoolEnabled,
          checklistEnabled,
          aaEnabled,
          aaLocked: false,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        addActivityLogToBatch(batch, {
          circleId,
          actorMemberId: currentUid,
          actionType: 'event_created',
          summary: `发起了新组局「${normalizedTitle}」`,
          eventId: newEventRef.id,
          deterministicId: `event_created_${newEventRef.id}`,
        });
        await batch.commit();
      }
      onClose();
    } catch (err) {
      handleFirestoreError(
        err,
        editingEvent ? OperationType.UPDATE : OperationType.CREATE,
        editingEvent ? `circles/${circleId}/events/${editingEvent.id}` : `circles/${circleId}/events`
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#EFE9DF] max-h-[92vh] overflow-y-auto custom-scroll">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-base text-[#2D2A26]">
            {isEditing ? (coEditOnly ? '协助完善活动信息' : '编辑组局活动') : '发起新组局 🎉'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-[#F3EFE8] text-[#7D7162] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block">
            <span className="text-xs font-medium text-[#6B6155]">活动标题 *</span>
            <input
              type="text"
              required
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：跨年别墅火锅桌游局 / 崇礼周末滑雪"
              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF7340]/30"
            />
          </label>

          {/* Category */}
          <div>
            <span className="text-xs font-medium text-[#6B6155]">主题标签</span>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {(Object.keys(CATEGORY_META) as EventCategory[]).map((catKey) => {
                const m = CATEGORY_META[catKey];
                const active = category === catKey;
                return (
                  <button
                    key={catKey}
                    type="button"
                    onClick={() => handleSelectCategory(catKey)}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                      active
                        ? `${m.bg} ${m.text} ${m.border} ring-1 ring-current`
                        : 'bg-[#FAF8F4] border-[#E5DDD0] text-[#756A5D]'
                    }`}
                  >
                    {m.emoji} {m.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Time Mode (creator/admin) */}
          {!coEditOnly && (
            <>
              <div>
                <span className="text-xs font-medium text-[#6B6155]">时间模式</span>
                <div className="grid grid-cols-3 gap-1.5 bg-[#F5F1E9] p-1 rounded-2xl mt-1.5">
                  {(
                    [
                      ['single', '单次固定'],
                      ['recurring', '周期重复'],
                      ['polling', '待定凑时间'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTimeMode(id)}
                      className={`py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        timeMode === id ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#847869]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {timeMode === 'single' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-xs font-medium text-[#6B6155]">开始时间</span>
                    <input
                      type="datetime-local"
                      required
                      value={startAt}
                      onChange={(e) => setStartAt(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-[#6B6155]">结束时间</span>
                    <input
                      type="datetime-local"
                      value={endAt}
                      onChange={(e) => setEndAt(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  </label>
                </div>
              )}

              {timeMode === 'recurring' && (
                <div className="rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] p-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-xs font-medium text-[#6B6155]">重复频率</span>
                      <select
                        value={recurrenceFreq}
                        onChange={(e) => setRecurrenceFreq(e.target.value as RecurrenceFreq)}
                        className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm"
                      >
                        <option value="weekly">每周一次</option>
                        <option value="biweekly">每两周一次</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-[#6B6155]">星期</span>
                      <select
                        value={recurrenceWeekday}
                        onChange={(e) => setRecurrenceWeekday(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm"
                      >
                        {WEEKDAY_LABELS.map((l, i) => (
                          <option key={l} value={i}>{l}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-xs font-medium text-[#6B6155]">开始时刻</span>
                      <input
                        type="time"
                        value={recurrenceTime}
                        onChange={(e) => setRecurrenceTime(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-[#6B6155]">持续分钟</span>
                      <input
                        type="number"
                        min={15}
                        max={1440}
                        step={15}
                        value={recurrenceDurationMins}
                        onChange={(e) => setRecurrenceDurationMins(Number(e.target.value))}
                        className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-white px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                </div>
              )}
            </>
          )}

          {timeMode === 'polling' && (() => {
            const slotsLockedForCoEdit = coEditOnly && Boolean(editingEvent?.selectedSlotId);
            return (
              <div className={`rounded-2xl bg-[#F6FBFF] border border-[#CBE4FA] p-3 space-y-2.5 ${slotsLockedForCoEdit ? 'opacity-75' : ''}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-[#1D6FA5]">候选日期（自动提示休假重合人数）</span>
                  {slotsLockedForCoEdit ? (
                    <span className="text-[11px] text-[#7D7162]">已敲定候选日期，如需调整请联系发起人或管理员</span>
                  ) : (
                    candidateSlots.length < 6 && (
                      <button
                        type="button"
                        onClick={addCandidateSlot}
                        className="inline-flex items-center gap-0.5 text-xs font-medium text-[#1D6FA5] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> 加候选
                      </button>
                    )
                  )}
                </div>
                {candidateSlots.map((slot, idx) => {
                  const freeCount = countFreeOnDate(slot.date);
                  return (
                    <div key={slot.id} className="bg-white rounded-xl p-2.5 border border-[#DCEBF7] space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="date"
                          disabled={slotsLockedForCoEdit}
                          value={slot.date}
                          onChange={(e) => updateSlot(idx, { date: e.target.value })}
                          className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs disabled:bg-[#F3EFE8]"
                        />
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#ECF8F3] text-[#1E7A5B]">
                          {freeCount} 人有空
                        </span>
                        {!slotsLockedForCoEdit &&
                          candidateSlots.length > 2 &&
                          !(coEditOnly && editingEvent?.selectedSlotId === slot.id) && (
                            <button
                              type="button"
                              onClick={() => removeSlot(idx)}
                              className="p-1 text-[#A69A8B] hover:text-[#D14343] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          disabled={slotsLockedForCoEdit}
                          maxLength={40}
                          value={slot.label}
                          onChange={(e) => updateSlot(idx, { label: e.target.value })}
                          placeholder="说明如：周六全天"
                          className="col-span-3 sm:col-span-1 rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs disabled:bg-[#F3EFE8]"
                        />
                        <input
                          type="time"
                          disabled={slotsLockedForCoEdit}
                          value={slot.startTime}
                          onChange={(e) => updateSlot(idx, { startTime: e.target.value })}
                          className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs disabled:bg-[#F3EFE8]"
                        />
                        <input
                          type="time"
                          disabled={slotsLockedForCoEdit}
                          value={slot.endTime}
                          onChange={(e) => updateSlot(idx, { endTime: e.target.value })}
                          className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs disabled:bg-[#F3EFE8]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          <label className="block">
            <span className="text-xs font-medium text-[#6B6155]">地点 / 集合点</span>
            <input
              type="text"
              maxLength={160}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="例如：莫干山路 88 号小院 / 线上语音频道"
              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF7340]/30"
            />
          </label>

          <label className="block">
            <span className="text-xs font-medium text-[#6B6155]">活动说明与安排</span>
            <textarea
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="写清楚玩法、预算参考、注意事项，朋友也可以补充完善～"
              className="mt-1 w-full rounded-xl border border-[#E5DDD0] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF7340]/30"
            />
          </label>

          {/* Optional Preparation Modules */}
          <div className="rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold text-[#2D2A26]">按需启用筹备模块</span>
              <span className="text-[11px] text-[#7D7162]">勾选的才在工具栏与卡片中显示</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="flex items-center gap-2 rounded-xl bg-white border border-[#E5DDD0] px-3 py-2.5 cursor-pointer hover:border-[#1D6FA5]">
                <input
                  type="checkbox"
                  checked={carpoolEnabled}
                  onChange={(e) => {
                    setModulesTouched(true);
                    setCarpoolEnabled(e.target.checked);
                  }}
                  className="accent-[#1D6FA5] w-4 h-4 shrink-0"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#2D2A26]">🚗 顺路拼车</span>
                  <span className="block text-[11px] text-[#7D7162]">发车占座</span>
                </span>
              </label>

              <label className="flex items-center gap-2 rounded-xl bg-white border border-[#E5DDD0] px-3 py-2.5 cursor-pointer hover:border-[#6A3EC8]">
                <input
                  type="checkbox"
                  checked={checklistEnabled}
                  onChange={(e) => {
                    setModulesTouched(true);
                    setChecklistEnabled(e.target.checked);
                  }}
                  className="accent-[#6A3EC8] w-4 h-4 shrink-0"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#2D2A26]">🎒 物资分工</span>
                  <span className="block text-[11px] text-[#7D7162]">缺口认领</span>
                </span>
              </label>

              <label
                className={`flex items-center gap-2 rounded-xl bg-white border border-[#E5DDD0] px-3 py-2.5 ${
                  (coEditOnly && editingEvent?.aaLocked) || hasExistingExpenses
                    ? 'opacity-55 cursor-not-allowed'
                    : 'cursor-pointer hover:border-[#C8532B]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={hasExistingExpenses ? true : aaEnabled}
                  disabled={Boolean((coEditOnly && editingEvent?.aaLocked) || hasExistingExpenses)}
                  onChange={(e) => {
                    setModulesTouched(true);
                    setAaEnabled(e.target.checked);
                  }}
                  className="accent-[#C8532B] w-4 h-4 shrink-0"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-[#2D2A26]">🧾 AA 账单</span>
                  <span className="block text-[11px] text-[#7D7162]">
                    {hasExistingExpenses
                      ? '已有账单记录不可关闭'
                      : coEditOnly && editingEvent?.aaLocked
                      ? '已锁定'
                      : '垫付算账'}
                  </span>
                </span>
              </label>
            </div>
            {!isEditing && !modulesTouched && (
              <p className="text-[11px] text-[#8E8273]">
                已根据所选主题自动推荐默认模块，你也可以随时手动点选调整。
              </p>
            )}
          </div>

          {!coEditOnly && (
            <label className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3.5 py-2.5 cursor-pointer">
              <span className="text-xs font-medium text-[#4A4239]">允许全员共编核心信息</span>
              <input
                type="checkbox"
                checked={editPolicy === 'all_members'}
                onChange={(e) =>
                  setEditPolicy(e.target.checked ? 'all_members' : 'host_admin_only')
                }
                className="accent-[#FF7340] w-4 h-4"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={saving || !title.trim()}
            className="w-full py-2.5 rounded-2xl bg-[#FF7340] text-white text-sm font-semibold hover:bg-[#EB612E] disabled:opacity-50 transition cursor-pointer"
          >
            {saving ? '保存中...' : isEditing ? '保存修改' : '发布组局卡片'}
          </button>
        </form>
      </div>
    </div>
  );
}
