import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { addDoc, collection, doc, Timestamp, updateDoc } from 'firebase/firestore';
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
import { CATEGORY_META, WEEKDAY_LABELS } from '../types';
import { doesAvailabilityMatchDate, toDateKey } from '../utils/icsAndSummary';

interface CreateEditEventModalProps {
  circleId: string;
  currentUid: string;
  isAdmin: boolean;
  editingEvent: EventDoc | null;
  prefillDate?: string | null;
  availabilities: AvailabilityDoc[];
  onClose: () => void;
  onLogActivity: (actionType: string, summary: string, eventId?: string) => Promise<void>;
}

export function CreateEditEventModal({
  circleId,
  currentUid,
  isAdmin,
  editingEvent,
  prefillDate,
  availabilities,
  onClose,
  onLogActivity,
}: CreateEditEventModalProps) {
  const defaultDate = prefillDate || toDateKey(new Date());
  const isEditing = Boolean(editingEvent);
  const canEditPolicy = !editingEvent || editingEvent.creatorId === currentUid || isAdmin;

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
  const [aaEnabled, setAaEnabled] = useState(editingEvent?.aaEnabled ?? false);
  const [saving, setSaving] = useState(false);

  const countFreeOnDate = useMemo(() => {
    return (d: string) =>
      new Set(availabilities.filter((a) => doesAvailabilityMatchDate(a, d)).map((a) => a.memberId)).size;
  }, [availabilities]);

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
    setCandidateSlots((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);

    const normalizedSlots =
      timeMode === 'polling'
        ? candidateSlots.map((s, i) => ({
            id: s.id || `slot-${i + 1}`,
            date: s.date || defaultDate,
            startTime: s.startTime || '14:00',
            endTime: s.endTime || '20:00',
            label: (s.label || `${s.date.slice(5)} ${s.startTime}`).trim().slice(0, 40),
          }))
        : [];

    const nowTs = Timestamp.now();

    try {
      if (editingEvent) {
        const refPath = `circles/${circleId}/events/${editingEvent.id}`;
        const canFullEdit = editingEvent.creatorId === currentUid || isAdmin;
        const payload = canFullEdit
          ? {
              title: title.trim().slice(0, 80),
              category,
              timeMode,
              startAt: timeMode === 'polling' ? '' : startAt,
              endAt: timeMode === 'polling' ? '' : endAt,
              recurrenceFreq: timeMode === 'recurring' ? recurrenceFreq : 'none',
              recurrenceWeekday,
              recurrenceTime,
              recurrenceDurationMins: Math.min(1440, Math.max(15, Math.round(recurrenceDurationMins))),
              candidateSlots: normalizedSlots,
              location: location.trim().slice(0, 160),
              description: description.trim().slice(0, 2000),
              editPolicy,
              aaEnabled,
              updatedAt: nowTs,
            }
          : {
              title: title.trim().slice(0, 80),
              category,
              location: location.trim().slice(0, 160),
              description: description.trim().slice(0, 2000),
              candidateSlots: normalizedSlots,
              updatedAt: nowTs,
            };

        await updateDoc(doc(db, refPath), payload);
        await onLogActivity('event_updated', `更新了组局「${title.trim()}」`, editingEvent.id);
      } else {
        const colPath = `circles/${circleId}/events`;
        const created = await addDoc(collection(db, colPath), {
          circleId,
          creatorId: currentUid,
          title: title.trim().slice(0, 80),
          category,
          timeMode,
          startAt: timeMode === 'polling' ? '' : startAt,
          endAt: timeMode === 'polling' ? '' : endAt,
          recurrenceFreq: timeMode === 'recurring' ? recurrenceFreq : 'none',
          recurrenceWeekday,
          recurrenceTime,
          recurrenceDurationMins: Math.min(1440, Math.max(15, Math.round(recurrenceDurationMins))),
          candidateSlots: normalizedSlots,
          selectedSlotId: '',
          location: location.trim().slice(0, 160),
          description: description.trim().slice(0, 2000),
          editPolicy,
          isLocked: false,
          isPinned: false,
          aaEnabled,
          aaLocked: false,
          status: 'active',
          createdAt: nowTs,
          updatedAt: nowTs,
        });
        await onLogActivity('event_created', `发起了新组局「${title.trim()}」`, created.id);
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

  const coEditOnly = Boolean(editingEvent && !canEditPolicy);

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
                    onClick={() => setCategory(catKey)}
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

          {timeMode === 'polling' && (
            <div className="rounded-2xl bg-[#F6FBFF] border border-[#CBE4FA] p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1D6FA5]">候选日期（自动提示休假重合人数）</span>
                {candidateSlots.length < 6 && (
                  <button
                    type="button"
                    onClick={addCandidateSlot}
                    className="inline-flex items-center gap-0.5 text-xs font-medium text-[#1D6FA5] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> 加候选
                  </button>
                )}
              </div>
              {candidateSlots.map((slot, idx) => {
                const freeCount = countFreeOnDate(slot.date);
                return (
                  <div key={slot.id} className="bg-white rounded-xl p-2.5 border border-[#DCEBF7] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="date"
                        value={slot.date}
                        onChange={(e) => updateSlot(idx, { date: e.target.value })}
                        className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs"
                      />
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#ECF8F3] text-[#1E7A5B]">
                        {freeCount} 人有空
                      </span>
                      {candidateSlots.length > 2 && (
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
                        maxLength={40}
                        value={slot.label}
                        onChange={(e) => updateSlot(idx, { label: e.target.value })}
                        placeholder="说明如：周六全天"
                        className="col-span-3 sm:col-span-1 rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs"
                      />
                      <input
                        type="time"
                        value={slot.startTime}
                        onChange={(e) => updateSlot(idx, { startTime: e.target.value })}
                        className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs"
                      />
                      <input
                        type="time"
                        value={slot.endTime}
                        onChange={(e) => updateSlot(idx, { endTime: e.target.value })}
                        className="rounded-lg border border-[#E5DDD0] px-2 py-1 text-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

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

          {!coEditOnly && (
            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2.5 cursor-pointer">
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

              <label className="flex items-center justify-between gap-2 rounded-2xl bg-[#FAF8F4] border border-[#EDE6DA] px-3 py-2.5 cursor-pointer">
                <span className="text-xs font-medium text-[#4A4239]">开启 AA 账单记账</span>
                <input
                  type="checkbox"
                  checked={aaEnabled}
                  onChange={(e) => setAaEnabled(e.target.checked)}
                  className="accent-[#FF7340] w-4 h-4"
                />
              </label>
            </div>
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
