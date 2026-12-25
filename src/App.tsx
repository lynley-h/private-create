import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  LayoutGrid,
  LogOut,
  Plus,
  Settings2,
  Sparkles,
  KeyRound,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  ActivityLogDoc,
  AvailabilityDoc,
  CarpoolDoc,
  ChecklistItemDoc,
  CircleDoc,
  CommentDoc,
  EventDoc,
  ExpenseDoc,
  MemberDoc,
  PollVoteDoc,
  RsvpDoc,
  SettlementDoc,
} from './types';
import { LandingPreview } from './components/LandingPreview';
import { AvailabilityCalendar } from './components/AvailabilityCalendar';
import { EventCard } from './components/EventCard';
import { EventDetailDrawer } from './components/EventDetailDrawer';
import { CreateEditEventModal } from './components/CreateEditEventModal';
import { CircleAdminModal } from './components/CircleAdminModal';
import { apiRequest } from './utils/api';
import {
  getEventEntriesForDate,
  getEventPrimaryDateKey,
  parseDateKey,
  toDateKey,
  type CalendarEventEntry,
} from './utils/icsAndSummary';

const ACTIVE_CIRCLE_STORAGE_KEY = 'gatherboard_active_circle_id';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isEmbedded] = useState(() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  });

  // URL deep-link params
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const pendingJoinCode = urlParams.get('join')?.toUpperCase() || null;
  const deepCircleId = urlParams.get('circle') || null;
  const deepEventId = urlParams.get('event') || null;

  // Circle & subcollection state
  const [circles, setCircles] = useState<CircleDoc[]>([]);
  const [circlesLoaded, setCirclesLoaded] = useState(false);
  const [activeCircleId, setActiveCircleId] = useState<string | null>(
    deepCircleId || localStorage.getItem(ACTIVE_CIRCLE_STORAGE_KEY)
  );

  const [members, setMembers] = useState<MemberDoc[]>([]);
  const [availabilities, setAvailabilities] = useState<AvailabilityDoc[]>([]);
  const [events, setEvents] = useState<EventDoc[]>([]);
  const [pollVotes, setPollVotes] = useState<PollVoteDoc[]>([]);
  const [rsvps, setRsvps] = useState<RsvpDoc[]>([]);
  const [carpools, setCarpools] = useState<CarpoolDoc[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItemDoc[]>([]);
  const [expenses, setExpenses] = useState<ExpenseDoc[]>([]);
  const [settlements, setSettlements] = useState<SettlementDoc[]>([]);
  const [comments, setComments] = useState<CommentDoc[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogDoc[]>([]);

  // UI state
  const [mobileTab, setMobileTab] = useState<'board' | 'calendar'>('board');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(deepEventId);
  const [selectedEventOcc, setSelectedEventOcc] = useState<string | null>(null);
  const [selectedFocusSlotId, setSelectedFocusSlotId] = useState<string | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => toDateKey(new Date()));
  const [focusMonthRequest, setFocusMonthRequest] = useState<{
    year: number;
    month: number;
    nonce: number;
  } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventDoc | null>(null);
  const [prefillDate, setPrefillDate] = useState<string | null>(null);
  const [showAddAvailModal, setShowAddAvailModal] = useState(false);
  const [showFabMenu, setShowFabMenu] = useState(false);
  const [circleModalMode, setCircleModalMode] = useState<
    null | 'switch' | 'create' | 'join' | 'admin' | 'profile'
  >(null);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const [autoJoinHandled, setAutoJoinHandled] = useState(false);

  const notify = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.msg === msg ? null : prev));
    }, 3200);
  }, []);

  // Auth listener & circles listener (strictly gated on auth.currentUser)
  useEffect(() => {
    let unsubCircles: Unsubscribe | null = null;
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      unsubCircles?.();
      unsubCircles = null;

      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setCircles([]);
        setCirclesLoaded(false);
        setMembers([]);
        setAvailabilities([]);
        setEvents([]);
        setPollVotes([]);
        setRsvps([]);
        setCarpools([]);
        setChecklist([]);
        setExpenses([]);
        setSettlements([]);
        setComments([]);
        setActivityLogs([]);
        return;
      }

      const q = query(
        collection(db, 'circles'),
        where('memberIds', 'array-contains', nextUser.uid)
      );
      unsubCircles = onSnapshot(
        q,
        (snap) => {
          const list: CircleDoc[] = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CircleDoc, 'id'>),
          }));
          setCircles(list);
          setCirclesLoaded(true);
        },
        (err) => {
          setCirclesLoaded(true);
          handleFirestoreError(err, OperationType.LIST, 'circles');
        }
      );
    });

    return () => {
      unsubCircles?.();
      unsubAuth();
    };
  }, []);

  // Auto-join from ?join=CODE after sign-in
  useEffect(() => {
    if (!user || !pendingJoinCode || autoJoinHandled) return;
    setAutoJoinHandled(true);
    apiRequest<{ circleId: string }>('/api/circles/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode: pendingJoinCode }),
    })
      .then((res) => {
        setActiveCircleId(res.circleId);
        localStorage.setItem(ACTIVE_CIRCLE_STORAGE_KEY, res.circleId);
        notify('已通过邀请链接加入圈子！');
        const cleaned = new URL(window.location.href);
        cleaned.searchParams.delete('join');
        window.history.replaceState({}, '', cleaned.toString());
      })
      .catch((err) => {
        notify(err instanceof Error ? err.message : '自动加入失败', true);
      });
  }, [user, pendingJoinCode, autoJoinHandled, notify]);

  // Select valid active circle
  useEffect(() => {
    if (!circlesLoaded) return;
    if (circles.length === 0) {
      setActiveCircleId(null);
      return;
    }
    if (!activeCircleId || !circles.some((c) => c.id === activeCircleId)) {
      const next = circles[0].id;
      setActiveCircleId(next);
      localStorage.setItem(ACTIVE_CIRCLE_STORAGE_KEY, next);
    }
  }, [circles, circlesLoaded, activeCircleId]);

  const activeCircle = useMemo(
    () => circles.find((c) => c.id === activeCircleId) || null,
    [circles, activeCircleId]
  );

  // Subscribe to active circle subcollections (strictly gated on user && activeCircle)
  useEffect(() => {
    if (!user || !activeCircle) return;
    const cid = activeCircle.id;
    const unsubs: Unsubscribe[] = [];

    const listen = <T extends Record<string, any>>(
      sub: string,
      setter: (items: T[]) => void,
      mapper: (id: string, data: any) => T
    ) => {
      const path = `circles/${cid}/${sub}`;
      unsubs.push(
        onSnapshot(
          collection(db, path),
          (snap) => {
            setter(snap.docs.map((d) => mapper(d.id, d.data())));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, path)
        )
      );
    };

    listen<MemberDoc>('members', setMembers, (id, d) => ({ ...(d as MemberDoc), uid: d.uid || id }));
    listen<AvailabilityDoc>('availabilities', setAvailabilities, (id, d) => ({ id, ...d }));
    listen<EventDoc>('events', setEvents, (id, d) => ({ id, ...d }));
    listen<PollVoteDoc>('pollVotes', setPollVotes, (id, d) => ({ id, ...d }));
    listen<RsvpDoc>('rsvps', setRsvps, (id, d) => ({ id, ...d }));
    listen<CarpoolDoc>('carpools', setCarpools, (id, d) => ({ id, ...d }));
    listen<ChecklistItemDoc>('checklist', setChecklist, (id, d) => ({ id, ...d }));
    listen<ExpenseDoc>('expenses', setExpenses, (id, d) => ({ id, ...d }));
    listen<SettlementDoc>('settlements', setSettlements, (id, d) => ({ id, ...d }));
    listen<CommentDoc>('comments', setComments, (id, d) => ({ id, ...d }));
    listen<ActivityLogDoc>('activityLogs', setActivityLogs, (id, d) => ({ id, ...d }));

    return () => {
      for (const u of unsubs) u();
    };
  }, [user, activeCircle?.id]);

  // Snapshot previous lastSeenAt once per circle visit for unread dot highlighting
  const seenSnapshotRef = useRef<Record<string, number>>({});
  const myMember = useMemo(
    () => (user ? members.find((m) => m.uid === user.uid) : undefined),
    [members, user]
  );

  useEffect(() => {
    if (!activeCircle || !user || !myMember) return;
    const cid = activeCircle.id;
    if (seenSnapshotRef.current[cid] === undefined) {
      seenSnapshotRef.current[cid] = myMember.lastSeenAt?.toMillis?.() || 0;
      const memberPath = `circles/${cid}/members/${user.uid}`;
      updateDoc(doc(db, memberPath), { lastSeenAt: Timestamp.now() }).catch(() => {});
    }
  }, [activeCircle?.id, user?.uid, Boolean(myMember)]);

  const membersById = useMemo(() => {
    const map: Record<string, MemberDoc> = {};
    for (const m of members) map[m.uid] = m;
    return map;
  }, [members]);

  const isAdmin = Boolean(activeCircle && user && activeCircle.adminIds.includes(user.uid));

  const sortedEvents = useMemo(() => {
    const filtered = events.filter((e) => (showArchived ? true : e.status === 'active'));
    return filtered.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      const aPol = a.timeMode === 'polling' && !a.selectedSlotId ? 0 : 1;
      const bPol = b.timeMode === 'polling' && !b.selectedSlotId ? 0 : 1;
      if (aPol !== bPol) return aPol - bPol;
      return (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0);
    });
  }, [events, showArchived]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId]
  );

  const selectedDayEntriesByEventId = useMemo(() => {
    const map: Record<string, CalendarEventEntry> = {};
    for (const entry of getEventEntriesForDate(events, selectedDateKey)) {
      if (!map[entry.event.id]) map[entry.event.id] = entry;
    }
    return map;
  }, [events, selectedDateKey]);

  const openEventDrawer = useCallback(
    (eventId: string, occurrenceKey?: string, focusSlotId?: string) => {
      setSelectedEventId(eventId);
      setSelectedEventOcc(occurrenceKey || null);
      setSelectedFocusSlotId(focusSlotId || null);
    },
    []
  );

  const handleLocateEventOnCalendar = useCallback((ev: EventDoc) => {
    const targetDate = getEventPrimaryDateKey(ev);
    if (!targetDate) return;
    const dt = parseDateKey(targetDate);
    setSelectedDateKey(targetDate);
    setFocusMonthRequest({
      year: dt.getFullYear(),
      month: dt.getMonth(),
      nonce: Date.now(),
    });
    setMobileTab('calendar');
  }, []);

  const handleSignIn = async () => {
    if (window.location.hostname === '127.0.0.1') {
      const next = new URL(window.location.href);
      next.hostname = 'localhost';
      window.location.replace(next.toString());
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (err: any) {
      const code = err?.code || '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/unauthorized-domain'
      ) {
        setAuthError('当前窗口拦截了登录弹窗或域名尚在生效中，请点击右侧在新窗口打开重试。');
      } else {
        setAuthError('登录失败，请稍后重试。');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setSelectedEventId(null);
    setSelectedEventOcc(null);
    setSelectedFocusSlotId(null);
    setCircleModalMode(null);
  };

  const handleSelectCircle = (cid: string) => {
    setActiveCircleId(cid);
    localStorage.setItem(ACTIVE_CIRCLE_STORAGE_KEY, cid);
    setSelectedEventId(null);
    setSelectedEventOcc(null);
    setSelectedFocusSlotId(null);
  };

  const logActivity = useCallback(
    async (actionType: string, summary: string, eventId = '') => {
      if (!activeCircle || !user) return;
      const colPath = `circles/${activeCircle.id}/activityLogs`;
      try {
        await addDoc(collection(db, colPath), {
          circleId: activeCircle.id,
          eventId,
          actorMemberId: user.uid,
          actionType: actionType.slice(0, 40),
          summary: summary.slice(0, 300),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, colPath);
      }
    },
    [activeCircle?.id, user?.uid]
  );

  // Loading state
  if (!authReady) {
    return (
      <div className="min-h-screen paper-grid flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="text-3xl animate-bounce">🎉</div>
          <div className="text-xs text-[#8E8273]">正在翻开好友组局手账...</div>
        </div>
      </div>
    );
  }

  // Signed-out zero-login-wall interactive preview
  if (!user) {
    return (
      <LandingPreview
        onSignIn={handleSignIn}
        signingIn={signingIn}
        authError={authError}
        pendingInviteCode={pendingJoinCode}
        isEmbedded={isEmbedded}
      />
    );
  }

  // Empty state: signed in but no circle yet
  if (circlesLoaded && circles.length === 0) {
    return (
      <div className="min-h-screen paper-grid flex flex-col">
        <header className="h-16 px-4 sm:px-6 flex items-center justify-between max-w-4xl mx-auto w-full">
          <div className="flex items-center gap-2 font-bold text-[#2D2A26]">
            <span className="w-8 h-8 rounded-xl bg-[#FF7340] text-white flex items-center justify-center">🎉</span>
            友局 GatherBoard
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1 text-xs text-[#7D7162] hover:text-[#2D2A26] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> 退出登录
          </button>
        </header>
        <main className="flex-1 flex items-center justify-center px-4 py-8">
          <div className="scrapbook-card rounded-3xl p-6 sm:p-8 max-w-md w-full text-center space-y-5">
            <div className="text-4xl">🏕️</div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-extrabold text-[#2D2A26]">欢迎来到友局！</h1>
              <p className="text-sm text-[#6B6155]">
                先创建一个专属好友圈（可自带示例活动），或输入朋友发来的邀请口令加入现有圈子。
              </p>
            </div>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setCircleModalMode('create')}
                className="w-full py-3 rounded-2xl bg-[#FF7340] text-white font-semibold text-sm hover:bg-[#EB612E] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" /> 创建我的第一个圈子
              </button>
              <button
                type="button"
                onClick={() => setCircleModalMode('join')}
                className="w-full py-3 rounded-2xl bg-white border border-[#E5DDD0] text-[#3F3A33] font-semibold text-sm hover:bg-[#FAF8F4] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4 text-[#7D7162]" /> 输入邀请口令加入
              </button>
            </div>
          </div>
        </main>
        {circleModalMode && (
          <CircleAdminModal
            mode={circleModalMode}
            circles={circles}
            activeCircle={null}
            members={[]}
            currentUid={user.uid}
            onClose={() => setCircleModalMode(null)}
            onSelectCircle={handleSelectCircle}
            onNotify={notify}
            initialInviteCode={pendingJoinCode || ''}
          />
        )}
        {toast && <ToastBanner toast={toast} />}
      </div>
    );
  }

  return (
    <div className="min-h-screen paper-grid pb-24 lg:pb-10">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 backdrop-blur-md bg-[#FAF8F4]/90 border-b border-[#EDE6DA]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#FF7340] text-white flex items-center justify-center text-lg shadow-xs shrink-0">
              🎉
            </div>
            <button
              type="button"
              onClick={() => setCircleModalMode('switch')}
              className="flex items-center gap-1.5 min-w-0 px-2.5 py-1.5 rounded-2xl hover:bg-[#EFEAE0] transition cursor-pointer"
            >
              <span className="font-bold text-sm sm:text-base text-[#2D2A26] truncate">
                {activeCircle?.name || '加载圈子中...'}
              </span>
              <ChevronDown className="w-4 h-4 text-[#7D7162] shrink-0" />
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setCircleModalMode('admin')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FFF0E8] border border-[#F6C8AD] text-[#C8532B] text-xs font-semibold cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">管理与邀请</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setCircleModalMode('profile')}
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-white border border-[#E5DDD0] hover:bg-[#F7F3EC] transition cursor-pointer"
            >
              <span
                className="w-7 h-7 rounded-full flex items-center justify-center text-sm text-white"
                style={{ backgroundColor: myMember?.avatarColor || '#FF8A65' }}
              >
                {myMember?.avatarEmoji || '🙂'}
              </span>
              <span className="text-xs font-semibold text-[#2D2A26] hidden sm:inline max-w-[90px] truncate">
                {myMember?.nickname || '我'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="退出登录"
              className="p-2 rounded-full text-[#8E8273] hover:text-[#2D2A26] hover:bg-[#EFEAE0] cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Dual Tab Switcher */}
        <div className="lg:hidden px-4 pb-2.5">
          <div className="grid grid-cols-2 gap-1.5 bg-[#EFEAE0] p-1 rounded-2xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMobileTab('board')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-xl transition cursor-pointer ${
                mobileTab === 'board' ? 'bg-white text-[#2D2A26] shadow-xs' : 'text-[#7A6F62]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> 组局看板 ({sortedEvents.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileTab('calendar')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-xl transition cursor-pointer ${
                mobileTab === 'calendar' ? 'bg-white text-[#1E7A5B] shadow-xs' : 'text-[#7A6F62]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" /> 日程日历
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Dual-Column Workspace */}
      {activeCircle && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 lg:pt-6">
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Left Calendar (40% / 5 cols on desktop; tab-switched on mobile) */}
            <section
              className={`lg:col-span-5 lg:sticky lg:top-24 ${
                mobileTab === 'calendar' ? 'block' : 'hidden lg:block'
              }`}
            >
              <AvailabilityCalendar
                circleId={activeCircle.id}
                currentUid={user.uid}
                isAdmin={isAdmin}
                availabilities={availabilities}
                events={events}
                rsvps={rsvps}
                pollVotes={pollVotes}
                members={members}
                membersById={membersById}
                selectedDateKey={selectedDateKey}
                onSelectDateKey={setSelectedDateKey}
                focusMonthRequest={focusMonthRequest}
                onSelectEvent={(eventId, occKey, slotId) =>
                  openEventDrawer(eventId, occKey, slotId)
                }
                onCreateEventForDate={(dateKey) => {
                  setEditingEvent(null);
                  setPrefillDate(dateKey);
                  setShowCreateEvent(true);
                }}
                onLogActivity={logActivity}
                showAddModal={showAddAvailModal}
                onCloseAddModal={() => setShowAddAvailModal(false)}
                onOpenAddModal={() => setShowAddAvailModal(true)}
              />
            </section>

            {/* Right Active Event Board (60% / 7 cols on desktop; default on mobile) */}
            <section
              className={`lg:col-span-7 space-y-4 ${
                mobileTab === 'board' ? 'block' : 'hidden lg:block'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h1 className="font-extrabold text-lg text-[#2D2A26]">活跃组局看板</h1>
                  <p className="text-xs text-[#8E8273]">
                    置顶重点活动 · 凑时间投票 · 与左侧选中日期联动高亮
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#7D7162] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showArchived}
                      onChange={(e) => setShowArchived(e.target.checked)}
                      className="accent-[#FF7340]"
                    />
                    显示已归档
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEvent(null);
                      setPrefillDate(null);
                      setShowCreateEvent(true);
                    }}
                    className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FF7340] text-white text-xs font-bold shadow-sm hover:bg-[#EB612E] cursor-pointer"
                  >
                    <Plus className="w-4 h-4" /> 发起新组局
                  </button>
                </div>
              </div>

              {sortedEvents.length === 0 ? (
                <div className="scrapbook-card rounded-3xl p-8 text-center space-y-3">
                  <div className="text-4xl">🎈</div>
                  <div className="font-bold text-sm text-[#2D2A26]">还没有进行中的组局活动</div>
                  <p className="text-xs text-[#8E8273]">
                    可以先在「友局日程日历」标记哪天有空，或者直接发起一场新聚会！
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEvent(null);
                      setPrefillDate(null);
                      setShowCreateEvent(true);
                    }}
                    className="px-5 py-2.5 rounded-full bg-[#FF7340] text-white text-xs font-bold cursor-pointer"
                  >
                    发起第一场组局
                  </button>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {sortedEvents.map((ev) => {
                    const seenAt = seenSnapshotRef.current[activeCircle.id] || 0;
                    const updatedAt = ev.updatedAt?.toMillis?.() || 0;
                    const isUnread = seenAt > 0 && updatedAt > seenAt;
                    const dayEntry = selectedDayEntriesByEventId[ev.id];
                    const selectedDateBadge = dayEntry
                      ? `${Number(selectedDateKey.slice(5, 7))}月${Number(
                          selectedDateKey.slice(8, 10)
                        )}日当日`
                      : null;
                    const canLocate = Boolean(getEventPrimaryDateKey(ev));

                    return (
                      <EventCard
                        key={ev.id}
                        event={ev}
                        rsvps={rsvps.filter((r) => r.eventId === ev.id)}
                        carpools={carpools.filter((c) => c.eventId === ev.id)}
                        checklist={checklist.filter((c) => c.eventId === ev.id)}
                        isUnread={isUnread}
                        selectedDateBadge={selectedDateBadge}
                        onLocateOnCalendar={
                          canLocate ? () => handleLocateEventOnCalendar(ev) : undefined
                        }
                        onSelect={() =>
                          openEventDrawer(
                            ev.id,
                            dayEntry?.occurrenceKey,
                            dayEntry?.slot?.id
                          )
                        }
                      />
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>
      )}

      {/* Mobile Floating Action Button */}
      {activeCircle && (
        <div className="fixed bottom-5 right-5 z-30 lg:hidden flex flex-col items-end gap-2">
          {showFabMenu && (
            <div className="flex flex-col gap-2 items-end mb-1">
              <button
                type="button"
                onClick={() => {
                  setShowFabMenu(false);
                  setShowAddAvailModal(true);
                }}
                className="px-4 py-2.5 rounded-full bg-[#1E7A5B] text-white text-xs font-bold shadow-lg cursor-pointer"
              >
                🟢 发布休假 / 空闲
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowFabMenu(false);
                  setEditingEvent(null);
                  setPrefillDate(null);
                  setShowCreateEvent(true);
                }}
                className="px-4 py-2.5 rounded-full bg-[#FF7340] text-white text-xs font-bold shadow-lg cursor-pointer"
              >
                🎉 发起新组局
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowFabMenu((v) => !v)}
            aria-label="快捷发布"
            className={`w-14 h-14 rounded-full bg-[#FF7340] text-white shadow-xl flex items-center justify-center transition cursor-pointer ${
              showFabMenu ? 'rotate-45 bg-[#2D2A26]' : ''
            }`}
          >
            <Plus className="w-6 h-6" />
          </button>
        </div>
      )}

      {/* Drawers & Modals */}
      {activeCircle && selectedEvent && (
        <EventDetailDrawer
          circleId={activeCircle.id}
          event={selectedEvent}
          currentUid={user.uid}
          isAdmin={isAdmin}
          members={members}
          membersById={membersById}
          availabilities={availabilities}
          pollVotes={pollVotes}
          rsvps={rsvps}
          carpools={carpools}
          checklist={checklist}
          expenses={expenses}
          settlements={settlements}
          comments={comments}
          activityLogs={activityLogs}
          initialOccurrenceKey={selectedEventOcc}
          focusSlotId={selectedFocusSlotId}
          onClose={() => {
            setSelectedEventId(null);
            setSelectedEventOcc(null);
            setSelectedFocusSlotId(null);
          }}
          onEdit={() => {
            setEditingEvent(selectedEvent);
            setPrefillDate(null);
            setShowCreateEvent(true);
          }}
          onNotify={notify}
          onLogActivity={logActivity}
        />
      )}

      {activeCircle && showCreateEvent && (
        <CreateEditEventModal
          circleId={activeCircle.id}
          currentUid={user.uid}
          isAdmin={isAdmin}
          editingEvent={editingEvent}
          prefillDate={prefillDate}
          availabilities={availabilities}
          onClose={() => {
            setShowCreateEvent(false);
            setEditingEvent(null);
            setPrefillDate(null);
          }}
          onLogActivity={logActivity}
        />
      )}

      {circleModalMode && (
        <CircleAdminModal
          mode={circleModalMode}
          circles={circles}
          activeCircle={activeCircle}
          members={members}
          currentUid={user.uid}
          onClose={() => setCircleModalMode(null)}
          onSelectCircle={handleSelectCircle}
          onNotify={notify}
          initialInviteCode={pendingJoinCode || ''}
        />
      )}

      {toast && <ToastBanner toast={toast} />}
    </div>
  );
}

function ToastBanner({ toast }: { toast: { msg: string; isError?: boolean } }) {
  return (
    <div
      role="alert"
      className={`fixed top-20 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-full shadow-lg text-xs font-semibold flex items-center gap-2 border ${
        toast.isError
          ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
          : 'bg-[#2D2A26] border-[#2D2A26] text-white'
      }`}
    >
      {toast.isError ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-[#69C8A0]" />}
      {toast.msg}
    </div>
  );
}
