import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.join(__dirname, 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  console.error('Missing firebase-applet-config.json. Provision Firebase config before starting server.');
  process.exit(1);
}
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const adminApp = getApps().length
  ? getApps()[0]
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

const invitePreviewHits = new Map();
const INVITE_PREVIEW_WINDOW_MS = 60_000;
const INVITE_PREVIEW_MAX_HITS = 30;

function checkInvitePreviewRateLimit(ip) {
  const key = String(ip || 'unknown');
  const now = Date.now();
  if (invitePreviewHits.size > 1000) {
    for (const [k, stamps] of invitePreviewHits.entries()) {
      const fresh = stamps.filter((t) => now - t < INVITE_PREVIEW_WINDOW_MS);
      if (fresh.length === 0) {
        invitePreviewHits.delete(k);
      } else {
        invitePreviewHits.set(k, fresh);
      }
    }
  }
  const existing = invitePreviewHits.get(key) || [];
  const fresh = existing.filter((t) => now - t < INVITE_PREVIEW_WINDOW_MS);
  if (fresh.length >= INVITE_PREVIEW_MAX_HITS) {
    invitePreviewHits.set(key, fresh);
    return false;
  }
  fresh.push(now);
  invitePreviewHits.set(key, fresh);
  return true;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AVATAR_COLORS = ['#FF8A65', '#4DB6AC', '#64B5F6', '#9575CD', '#F06292', '#FFB74D', '#81C784', '#A1887F'];
const AVATAR_EMOJIS = ['🎉', '🎮', '⛷️', '🍕', '🍻', '🏕️', '🎲', '🎧', '🌟', '🐱', '🦊', '🐼'];

function generateInviteCode(len = 8) {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += INVITE_ALPHABET[crypto.randomInt(0, INVITE_ALPHABET.length)];
  }
  return out;
}

function cleanStr(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function cleanHexColor(value, seed) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim();
  }
  return pickAvatarColor(seed);
}

function pickAvatarColor(seed) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum += seed.charCodeAt(i);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}

function pickAvatarEmoji(seed) {
  let sum = 0;
  for (let i = 0; i < seed.length; i += 1) sum += seed.charCodeAt(i);
  return AVATAR_EMOJIS[sum % AVATAR_EMOJIS.length];
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: '请先登录后再操作' });
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) {
    return res.status(401).json({ error: '登录凭证无效' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = {
      uid: decoded.uid,
      name: cleanStr(decoded.name || '', 30) || '朋友',
    };
    return next();
  } catch {
    return res.status(401).json({ error: '登录状态已过期，请重新登录' });
  }
}

async function allocateUniqueInviteCode() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateInviteCode(8);
    const snap = await db.collection('circleInvites').doc(code).get();
    if (!snap.exists) return code;
  }
  throw new Error('生成邀请码失败，请重试');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(base, days) {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

function nextWeekdayDate(base, targetWeekday) {
  const d = new Date(base.getTime());
  const diff = (targetWeekday - d.getDay() + 7) % 7;
  d.setDate(d.getDate() + (diff === 0 ? 7 : diff));
  return d;
}

async function seedDemoData(circleId, ownerUid, ownerNickname) {
  const now = new Date();
  const nowTs = Timestamp.fromDate(now);
  const circleRef = db.collection('circles').doc(circleId);
  const batch = db.batch();

  const ev1Date = addDays(now, 6);
  const ev1End = addDays(ev1Date, 1);
  const ev1StartStr = `${formatDate(ev1Date)}T18:00`;
  const ev1EndStr = `${formatDate(ev1End)}T02:00`;

  const ev2Ref = circleRef.collection('events').doc();
  const ev1Ref = circleRef.collection('events').doc();
  const ev3Ref = circleRef.collection('events').doc();

  const nextFri = nextWeekdayDate(now, 5);
  const friKey = formatDate(nextFri);
  const janSat1 = nextWeekdayDate(addDays(now, 10), 6);
  const janSun1 = addDays(janSat1, 1);
  const janSat2 = addDays(janSat1, 7);
  const janSun2 = addDays(janSat2, 1);
  const janSat3 = addDays(janSat1, 14);
  const janSun3 = addDays(janSat3, 1);

  batch.set(ev1Ref, {
    circleId,
    creatorId: ownerUid,
    title: '跨年别墅桌游火锅局',
    category: 'newyear',
    timeMode: 'single',
    startAt: ev1StartStr,
    endAt: ev1EndStr,
    recurrenceFreq: 'none',
    recurrenceWeekday: ev1Date.getDay(),
    recurrenceTime: '18:00',
    recurrenceDurationMins: 480,
    candidateSlots: [],
    selectedSlotId: '',
    location: '莫干山路 88 号小院 · 客厅大长桌',
    description: '下午 17:30 开始准备食材，晚上先吃铜锅涮肉，吃完开德州/阿瓦隆，零点一起倒数！欢迎在下方认领酒水、桌游或发布顺路车位。',
    editPolicy: 'all_members',
    isLocked: false,
    isPinned: true,
    aaEnabled: true,
    aaLocked: false,
    status: 'active',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  batch.set(ev2Ref, {
    circleId,
    creatorId: ownerUid,
    title: '每周五晚固定开黑夜',
    category: 'game',
    timeMode: 'recurring',
    startAt: `${friKey}T20:30`,
    endAt: `${friKey}T23:30`,
    recurrenceFreq: 'weekly',
    recurrenceWeekday: 5,
    recurrenceTime: '20:30',
    recurrenceDurationMins: 180,
    candidateSlots: [],
    selectedSlotId: '',
    location: '语音开黑频道（线上）',
    description: '默认每周五晚 20:30 集结！谁加班晚到、谁提前睡直接在当期报名里标一下，不影响下周循环。',
    editPolicy: 'all_members',
    isLocked: false,
    isPinned: false,
    aaEnabled: false,
    aaLocked: false,
    status: 'active',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  batch.set(ev3Ref, {
    circleId,
    creatorId: ownerUid,
    title: '一月崇礼周末滑雪团',
    category: 'ski',
    timeMode: 'polling',
    startAt: '',
    endAt: '',
    recurrenceFreq: 'none',
    recurrenceWeekday: 6,
    recurrenceTime: '08:00',
    recurrenceDurationMins: 1440,
    candidateSlots: [
      { id: 'slot-1', date: formatDate(janSat1), startTime: '08:00', endTime: '20:00', label: `${formatDate(janSat1).slice(5)}~${formatDate(janSun1).slice(5)} 周末` },
      { id: 'slot-2', date: formatDate(janSat2), startTime: '08:00', endTime: '20:00', label: `${formatDate(janSat2).slice(5)}~${formatDate(janSun2).slice(5)} 周末` },
      { id: 'slot-3', date: formatDate(janSat3), startTime: '08:00', endTime: '20:00', label: `${formatDate(janSat3).slice(5)}~${formatDate(janSun3).slice(5)} 周末` },
    ],
    selectedSlotId: '',
    location: '崇礼万龙 / 太舞（待大家敲定）',
    description: '先凑一下哪周大家都有空！敲定日期后再统一订民宿和拼车，把雪板塞后备箱。',
    editPolicy: 'all_members',
    isLocked: false,
    isPinned: false,
    aaEnabled: true,
    aaLocked: false,
    status: 'active',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Personal availability sample
  const availRef = circleRef.collection('availabilities').doc();
  batch.set(availRef, {
    circleId,
    memberId: ownerUid,
    kind: 'single',
    startDate: formatDate(ev1Date),
    endDate: formatDate(addDays(ev1Date, 2)),
    weekdays: [],
    timeHint: '全天有空',
    note: '跨年假期已请好，可随时接应大家',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample recurring availability
  const availRecRef = circleRef.collection('availabilities').doc();
  batch.set(availRecRef, {
    circleId,
    memberId: ownerUid,
    kind: 'recurring',
    startDate: formatDate(now),
    endDate: formatDate(addDays(now, 90)),
    weekdays: [5],
    timeHint: '20:00 后',
    note: '周五晚上基本都能上线开黑',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample RSVP on event 1
  const rsvpRef = circleRef.collection('rsvps').doc(`${ev1Ref.id}_once_${ownerUid}`);
  batch.set(rsvpRef, {
    circleId,
    eventId: ev1Ref.id,
    occurrenceKey: 'once',
    memberId: ownerUid,
    response: 'going',
    arrivalMode: 'full',
    lateTime: '',
    leaveTime: '',
    plusOnes: 0,
    note: '全程在，提前过去烧开水',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample carpool on event 1
  const carpoolRef = circleRef.collection('carpools').doc();
  batch.set(carpoolRef, {
    circleId,
    eventId: ev1Ref.id,
    occurrenceKey: 'once',
    driverId: ownerUid,
    type: 'offer',
    routeInfo: '市区地铁 2 号线世纪大道 → 沿途可顺路接人',
    departTime: '17:00 出发',
    totalSeats: 3,
    note: '后备箱挺大，带火锅底料和桌游也没问题',
    passengers: [],
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample checklist items on event 1
  const checklistData = [
    { category: 'food', title: '肥牛卷 / 羊肉卷 / 虾滑', ownerMemberId: '', isDone: false },
    { category: 'food', title: '气泡水 / 热红酒材料', ownerMemberId: ownerUid, isDone: true },
    { category: 'gear', title: '德州扑克筹码 + 阿瓦隆', ownerMemberId: '', isDone: false },
    { category: 'booking', title: '确认小院门锁密码与空调', ownerMemberId: ownerUid, isDone: false },
  ];
  for (const item of checklistData) {
    const ref = circleRef.collection('checklist').doc();
    batch.set(ref, {
      circleId,
      eventId: ev1Ref.id,
      occurrenceKey: 'once',
      createdBy: ownerUid,
      ...item,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
  }

  // Sample expense on event 1 (¥480.00 deposit)
  const expRef = circleRef.collection('expenses').doc();
  batch.set(expRef, {
    circleId,
    eventId: ev1Ref.id,
    occurrenceKey: 'once',
    createdBy: ownerUid,
    payerMemberId: ownerUid,
    category: 'stay',
    title: '小院场地定金（示例可删改）',
    amountCents: 48000,
    splitMode: 'all_weighted',
    splitWeights: { [ownerUid]: 1 },
    note: '活动结束后朋友报名齐了再按实际人数重算',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample poll vote on event 3
  const voteRef = circleRef.collection('pollVotes').doc(`${ev3Ref.id}_${ownerUid}`);
  batch.set(voteRef, {
    circleId,
    eventId: ev3Ref.id,
    memberId: ownerUid,
    slotIds: ['slot-1', 'slot-2'],
    updatedAt: nowTs,
  });

  // Sample comment on event 1
  const commentRef = circleRef.collection('comments').doc();
  batch.set(commentRef, {
    circleId,
    eventId: ev1Ref.id,
    occurrenceKey: 'once',
    authorId: ownerUid,
    content: '示例活动已帮你建好啦！右上角可以复制邀请链接发微信群，拉朋友们一起来填休假和报名～',
    createdAt: nowTs,
    updatedAt: nowTs,
  });

  // Sample activity log
  const logRef = circleRef.collection('activityLogs').doc();
  batch.set(logRef, {
    circleId,
    eventId: ev1Ref.id,
    actorMemberId: ownerUid,
    actionType: 'circle_seed',
    summary: `${ownerNickname} 创建了圈子并初始化了示例组局`,
    createdAt: nowTs,
  });

  await batch.commit();
}

// GET /api/invites/:code — Rate-limited, non-PII invite preview for pre-login onboarding
app.get('/api/invites/:code', async (req, res) => {
  try {
    if (!checkInvitePreviewRateLimit(req.ip)) {
      return res.status(429).json({ valid: false, error: '查询过于频繁，请稍后再试' });
    }
    const rawCode = cleanStr(req.params.code, 24).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawCode.length < 6 || rawCode.length > 16) {
      return res.status(400).json({ valid: false, error: '邀请口令格式无效' });
    }

    const inviteSnap = await db.collection('circleInvites').doc(rawCode).get();
    if (!inviteSnap.exists) {
      return res.status(404).json({ valid: false, error: '邀请口令不存在或已失效，请向圈主确认' });
    }
    const invite = inviteSnap.data();
    if (!invite.enabled) {
      return res.status(403).json({ valid: false, error: '该邀请口令已被圈主停用' });
    }

    const circleSnap = await db.collection('circles').doc(invite.circleId).get();
    if (!circleSnap.exists) {
      return res.status(404).json({ valid: false, error: '对应圈子不存在' });
    }
    const circle = circleSnap.data();
    if (!circle.inviteEnabled || circle.inviteCode !== rawCode) {
      return res.status(403).json({ valid: false, error: '该邀请口令已失效或停用' });
    }

    return res.json({
      valid: true,
      inviteCode: rawCode,
      circleName: circle.name,
      memberCount: Array.isArray(circle.memberIds) ? circle.memberIds.length : 0,
    });
  } catch (err) {
    console.error('Invite preview error:', err);
    return res.status(500).json({ valid: false, error: '查询邀请口令失败，请稍后重试' });
  }
});

// POST /api/circles — create a new circle
app.post('/api/circles', requireAuth, async (req, res) => {
  try {
    const name = cleanStr(req.body?.name, 60);
    if (!name) {
      return res.status(400).json({ error: '请填写圈子名称' });
    }
    const seedDemo = Boolean(req.body?.seedDemo);
    const nickname = cleanStr(req.body?.nickname, 30) || req.user.name;
    const avatarEmoji = cleanStr(req.body?.avatarEmoji, 12) || pickAvatarEmoji(req.user.uid);
    const avatarColor = cleanHexColor(req.body?.avatarColor, req.user.uid);

    const inviteCode = await allocateUniqueInviteCode();
    const circleRef = db.collection('circles').doc();
    const nowTs = Timestamp.now();

    await db.runTransaction(async (tx) => {
      tx.set(circleRef, {
        name,
        inviteCode,
        inviteEnabled: true,
        ownerId: req.user.uid,
        adminIds: [req.user.uid],
        memberIds: [req.user.uid],
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(db.collection('circleInvites').doc(inviteCode), {
        circleId: circleRef.id,
        enabled: true,
        createdAt: nowTs,
      });
      tx.set(circleRef.collection('members').doc(req.user.uid), {
        uid: req.user.uid,
        circleId: circleRef.id,
        nickname,
        avatarEmoji,
        avatarColor,
        role: 'owner',
        isRemoved: false,
        joinedAt: nowTs,
        lastSeenAt: nowTs,
      });
      tx.set(circleRef.collection('activityLogs').doc(), {
        circleId: circleRef.id,
        eventId: '',
        actorMemberId: req.user.uid,
        actionType: 'circle_created',
        summary: `${nickname} 创建了圈子「${name}」`,
        createdAt: nowTs,
      });
    });

    if (seedDemo) {
      await seedDemoData(circleRef.id, req.user.uid, nickname);
    }

    return res.status(201).json({ circleId: circleRef.id, inviteCode });
  } catch (err) {
    console.error('Create circle error:', err);
    return res.status(500).json({ error: '创建圈子失败，请稍后重试' });
  }
});

// POST /api/circles/join — join a circle via invite code
app.post('/api/circles/join', requireAuth, async (req, res) => {
  try {
    const rawCode = cleanStr(req.body?.inviteCode, 16).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawCode.length < 6) {
      return res.status(400).json({ error: '请输入有效的圈子邀请口令' });
    }
    const nickname = cleanStr(req.body?.nickname, 30) || req.user.name;
    const avatarEmoji = cleanStr(req.body?.avatarEmoji, 12) || pickAvatarEmoji(req.user.uid);
    const avatarColor = cleanHexColor(req.body?.avatarColor, req.user.uid);

    const inviteRef = db.collection('circleInvites').doc(rawCode);
    const inviteSnap = await inviteRef.get();
    if (!inviteSnap.exists) {
      return res.status(404).json({ error: '邀请口令不存在或已失效，请向圈主确认' });
    }
    const invite = inviteSnap.data();
    if (!invite.enabled) {
      return res.status(403).json({ error: '该邀请口令已被圈主停用' });
    }

    const circleRef = db.collection('circles').doc(invite.circleId);
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const circleSnap = await tx.get(circleRef);
      if (!circleSnap.exists) {
        return { status: 404, error: '对应圈子不存在' };
      }
      const circle = circleSnap.data();
      if (!circle.inviteEnabled || circle.inviteCode !== rawCode) {
        return { status: 403, error: '该邀请口令已失效或停用' };
      }
      const memberRef = circleRef.collection('members').doc(req.user.uid);
      const memberSnap = await tx.get(memberRef);
      const alreadyMember = Array.isArray(circle.memberIds) && circle.memberIds.includes(req.user.uid);

      if (!alreadyMember) {
        tx.update(circleRef, {
          memberIds: FieldValue.arrayUnion(req.user.uid),
          updatedAt: nowTs,
        });
      }

      if (memberSnap.exists) {
        tx.update(memberRef, {
          isRemoved: false,
          lastSeenAt: nowTs,
        });
      } else {
        tx.set(memberRef, {
          uid: req.user.uid,
          circleId: circleRef.id,
          nickname,
          avatarEmoji,
          avatarColor,
          role: 'member',
          isRemoved: false,
          joinedAt: nowTs,
          lastSeenAt: nowTs,
        });
      }

      if (!alreadyMember) {
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId: circleRef.id,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'member_joined',
          summary: `${nickname} 加入了圈子`,
          createdAt: nowTs,
        });
      }

      return { status: 200, circleId: circleRef.id, alreadyMember };
    });

    if (result.error) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ circleId: result.circleId, alreadyMember: result.alreadyMember });
  } catch (err) {
    console.error('Join circle error:', err);
    return res.status(500).json({ error: '加入圈子失败，请稍后重试' });
  }
});

// PATCH /api/circles/:circleId/admin — Owner & Co-Admin actions
app.patch('/api/circles/:circleId/admin', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const action = cleanStr(req.body?.action, 40);
    if (!circleId || !action) {
      return res.status(400).json({ error: '请求参数不完整' });
    }

    const circleRef = db.collection('circles').doc(circleId);
    const nowTs = Timestamp.now();

    if (action === 'reset_invite') {
      const newCode = await allocateUniqueInviteCode();
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(circleRef);
        if (!snap.exists) return { status: 404, error: '圈子不存在' };
        const circle = snap.data();
        if (circle.ownerId !== req.user.uid) {
          return { status: 403, error: '仅圈主可以重置邀请口令' };
        }
        const oldCode = circle.inviteCode;
        if (oldCode) {
          tx.delete(db.collection('circleInvites').doc(oldCode));
        }
        tx.set(db.collection('circleInvites').doc(newCode), {
          circleId,
          enabled: circle.inviteEnabled !== false,
          createdAt: nowTs,
        });
        tx.update(circleRef, { inviteCode: newCode, updatedAt: nowTs });
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'invite_reset',
          summary: '圈主重置了圈子邀请口令（旧链接已失效）',
          createdAt: nowTs,
        });
        return { status: 200, inviteCode: newCode };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.json({ inviteCode: result.inviteCode });
    }

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(circleRef);
      if (!snap.exists) return { status: 404, error: '圈子不存在' };
      const circle = snap.data();
      const isOwner = circle.ownerId === req.user.uid;
      const isAdmin = Array.isArray(circle.adminIds) && circle.adminIds.includes(req.user.uid);
      if (!isAdmin) return { status: 403, error: '需要管理员权限' };

      if (action === 'rename_circle') {
        const name = cleanStr(req.body?.name, 60);
        if (!name) return { status: 400, error: '圈子名称不能为空' };
        tx.update(circleRef, { name, updatedAt: nowTs });
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'circle_renamed',
          summary: `圈子名称更新为「${name}」`,
          createdAt: nowTs,
        });
        return { status: 200, ok: true };
      }

      if (action === 'toggle_invite') {
        if (!isOwner) return { status: 403, error: '仅圈主可以停用或启用邀请口令' };
        const enabled = Boolean(req.body?.enabled);
        tx.update(circleRef, { inviteEnabled: enabled, updatedAt: nowTs });
        if (circle.inviteCode) {
          tx.set(
            db.collection('circleInvites').doc(circle.inviteCode),
            { circleId, enabled, createdAt: nowTs },
            { merge: true }
          );
        }
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'invite_toggled',
          summary: enabled ? '圈主重新启用了邀请口令' : '圈主暂时停用了邀请口令',
          createdAt: nowTs,
        });
        return { status: 200, inviteEnabled: enabled };
      }

      if (action === 'set_member_role') {
        if (!isOwner) return { status: 403, error: '仅圈主可以任免协管员' };
        const targetUid = cleanStr(req.body?.targetUid, 128);
        const role = req.body?.role === 'co_admin' ? 'co_admin' : 'member';
        if (!targetUid || targetUid === circle.ownerId) {
          return { status: 400, error: '不能更改圈主角色' };
        }
        const memberRef = circleRef.collection('members').doc(targetUid);
        const memberSnap = await tx.get(memberRef);
        if (!memberSnap.exists || memberSnap.data().isRemoved) {
          return { status: 404, error: '成员不存在' };
        }
        tx.update(memberRef, { role });
        tx.update(circleRef, {
          adminIds: role === 'co_admin' ? FieldValue.arrayUnion(targetUid) : FieldValue.arrayRemove(targetUid),
          updatedAt: nowTs,
        });
        const targetName = memberSnap.data().nickname || '成员';
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'role_changed',
          summary: role === 'co_admin' ? `将「${targetName}」设为协管员` : `取消了「${targetName}」的协管员身份`,
          createdAt: nowTs,
        });
        return { status: 200, ok: true };
      }

      if (action === 'remove_member') {
        const targetUid = cleanStr(req.body?.targetUid, 128);
        if (!targetUid || targetUid === circle.ownerId) {
          return { status: 400, error: '不能移除圈主' };
        }
        const memberRef = circleRef.collection('members').doc(targetUid);
        const memberSnap = await tx.get(memberRef);
        if (!memberSnap.exists) return { status: 404, error: '成员不存在' };
        const targetData = memberSnap.data();
        if (!isOwner && targetData.role === 'co_admin') {
          return { status: 403, error: '协管员不能移除其他协管员' };
        }
        tx.update(memberRef, { isRemoved: true, role: 'member' });
        tx.update(circleRef, {
          memberIds: FieldValue.arrayRemove(targetUid),
          adminIds: FieldValue.arrayRemove(targetUid),
          updatedAt: nowTs,
        });
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'member_removed',
          summary: `移除了成员「${targetData.nickname || '成员'}」`,
          createdAt: nowTs,
        });
        return { status: 200, ok: true };
      }

      return { status: 400, error: '未知的管理操作' };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (err) {
    console.error('Admin action error:', err);
    return res.status(500).json({ error: '管理操作失败，请稍后重试' });
  }
});

// POST /api/circles/:circleId/carpools/:carpoolId/seat — Atomic seat claim/release
app.post('/api/circles/:circleId/carpools/:carpoolId/seat', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const carpoolId = cleanStr(req.params.carpoolId, 128);
    const action = cleanStr(req.body?.action, 20);
    const requestedSeats = Number(req.body?.seats ?? 1);
    const note = cleanStr(req.body?.note, 100);

    if (!['join', 'leave', 'claim', 'unclaim'].includes(action)) {
      return res.status(400).json({ error: '不支持的拼车操作' });
    }
    if ((action === 'join') && (!Number.isInteger(requestedSeats) || requestedSeats < 1 || requestedSeats > 10)) {
      return res.status(400).json({ error: '占座人数需为 1~10 的整数' });
    }

    const circleRef = db.collection('circles').doc(circleId);
    const carpoolRef = circleRef.collection('carpools').doc(carpoolId);
    const memberRef = circleRef.collection('members').doc(req.user.uid);
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const [circleSnap, carpoolSnap, memberSnap] = await Promise.all([
        tx.get(circleRef),
        tx.get(carpoolRef),
        tx.get(memberRef),
      ]);
      if (!circleSnap.exists || !Array.isArray(circleSnap.data().memberIds) || !circleSnap.data().memberIds.includes(req.user.uid)) {
        return { status: 403, error: '你不是该圈子成员' };
      }
      if (!carpoolSnap.exists) {
        return { status: 404, error: '拼车条目不存在或已删除' };
      }
      const carpool = carpoolSnap.data();
      const actorName = memberSnap.exists ? (memberSnap.data().nickname || '朋友') : req.user.name;
      const passengers = Array.isArray(carpool.passengers) ? [...carpool.passengers] : [];

      let nextPassengers = passengers;
      let logSummary = '';

      if (action === 'join') {
        if (carpool.type !== 'offer') return { status: 400, error: '该条不是车主提供车位' };
        if (carpool.driverId === req.user.uid) return { status: 400, error: '你是车主本人，无需占座' };
        const filtered = passengers.filter((p) => p.memberId !== req.user.uid);
        const usedSeats = filtered.reduce((acc, p) => acc + (Number(p.seats) || 1), 0);
        if (usedSeats + requestedSeats > carpool.totalSeats) {
          return { status: 409, error: `余位不足（当前仅剩 ${Math.max(0, carpool.totalSeats - usedSeats)} 个空位）` };
        }
        nextPassengers = [...filtered, { memberId: req.user.uid, seats: requestedSeats, note }];
        logSummary = `${actorName} 预定了顺路车位（${requestedSeats} 座）`;
      } else if (action === 'leave') {
        nextPassengers = passengers.filter((p) => p.memberId !== req.user.uid);
        logSummary = `${actorName} 取消了顺路占座`;
      } else if (action === 'claim') {
        if (carpool.type !== 'request') return { status: 400, error: '该条不是求捎带请求' };
        if (carpool.driverId === req.user.uid) return { status: 400, error: '你是发帖人本人，无需认领' };
        if (passengers.length > 0 && passengers[0].memberId !== req.user.uid) {
          return { status: 409, error: '该捎带请求已被其他车主认领' };
        }
        nextPassengers = [{ memberId: req.user.uid, seats: 1, note: note || '顺路可接' }];
        logSummary = `${actorName} 认领了顺路捎带请求`;
      } else if (action === 'unclaim') {
        if (carpool.type !== 'request') return { status: 400, error: '该条不是求捎带请求' };
        nextPassengers = passengers.filter((p) => p.memberId !== req.user.uid);
        logSummary = `${actorName} 取消了捎带认领`;
      }

      tx.update(carpoolRef, {
        passengers: nextPassengers,
        updatedAt: nowTs,
      });
      tx.set(circleRef.collection('activityLogs').doc(), {
        circleId,
        eventId: carpool.eventId || '',
        actorMemberId: req.user.uid,
        actionType: 'carpool_updated',
        summary: logSummary,
        createdAt: nowTs,
      });
      return { status: 200, passengers: nextPassengers };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ passengers: result.passengers });
  } catch (err) {
    console.error('Carpool seat error:', err);
    return res.status(500).json({ error: '拼车操作失败，请稍后重试' });
  }
});

const OCCURRENCE_KEY_RE = /^(once|[0-9]{4}-[0-9]{2}-[0-9]{2})$/;
const EXPENSE_CATEGORIES = new Set(['stay', 'ticket', 'food', 'transport', 'other']);
const SPLIT_MODES = new Set(['all_weighted', 'all_equal', 'custom']);
const SETTLEMENT_STATUSES = new Set(['pending', 'sent', 'confirmed']);

// POST /api/circles/:circleId/expenses — Server-validated AA expense creation
app.post('/api/circles/:circleId/expenses', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const eventId = cleanStr(req.body?.eventId, 128);
    const occurrenceKey = cleanStr(req.body?.occurrenceKey, 20);
    const payerMemberId = cleanStr(req.body?.payerMemberId, 128);
    const category = cleanStr(req.body?.category, 20);
    const title = cleanStr(req.body?.title, 120);
    const amountCents = Number(req.body?.amountCents);
    const splitMode = cleanStr(req.body?.splitMode, 20);
    const note = cleanStr(req.body?.note, 200);
    const rawWeights = req.body?.splitWeights;

    if (!circleId || !eventId || !OCCURRENCE_KEY_RE.test(occurrenceKey)) {
      return res.status(400).json({ error: '活动或期次参数无效' });
    }
    if (!title) return res.status(400).json({ error: '请填写消费项目名称' });
    if (!EXPENSE_CATEGORIES.has(category)) return res.status(400).json({ error: '消费分类无效' });
    if (!SPLIT_MODES.has(splitMode)) return res.status(400).json({ error: '分摊方式无效' });
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 100000000) {
      return res.status(400).json({ error: '金额需为 0.01 ~ 1,000,000.00 元之间' });
    }
    if (!rawWeights || typeof rawWeights !== 'object' || Array.isArray(rawWeights)) {
      return res.status(400).json({ error: '分摊权重格式无效' });
    }
    const weightEntries = Object.entries(rawWeights);
    if (weightEntries.length < 1 || weightEntries.length > 100) {
      return res.status(400).json({ error: '分摊成员数量需在 1 ~ 100 人之间' });
    }

    const circleRef = db.collection('circles').doc(circleId);
    const eventRef = circleRef.collection('events').doc(eventId);
    const memberRef = circleRef.collection('members').doc(req.user.uid);
    const [circleSnap, eventSnap, memberSnap] = await Promise.all([
      circleRef.get(),
      eventRef.get(),
      memberRef.get(),
    ]);

    if (!circleSnap.exists) return res.status(404).json({ error: '圈子不存在' });
    const circle = circleSnap.data();
    const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
    const adminIds = Array.isArray(circle.adminIds) ? circle.adminIds : [];
    if (!memberIds.includes(req.user.uid)) return res.status(403).json({ error: '你不是该圈子成员' });
    if (!memberIds.includes(payerMemberId)) return res.status(400).json({ error: '垫付人必须是当前圈子成员' });
    if (!eventSnap.exists) return res.status(404).json({ error: '活动不存在' });

    const ev = eventSnap.data();
    const isAdmin = adminIds.includes(req.user.uid);
    if (!isAdmin && (ev.aaEnabled !== true || ev.aaLocked === true)) {
      return res.status(403).json({ error: ev.aaLocked ? 'AA 账单已锁定，请联系管理员解锁' : '请先开启 AA 账单记账' });
    }

    const memberSet = new Set(memberIds);
    const splitWeights = {};
    for (const [uid, w] of weightEntries) {
      if (!memberSet.has(uid)) {
        return res.status(400).json({ error: '分摊成员包含非圈内成员' });
      }
      const n = Number(w);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        return res.status(400).json({ error: '分摊权重需为 1 ~ 100 的整数' });
      }
      splitWeights[uid] = n;
    }

    const nowTs = Timestamp.now();
    const expRef = circleRef.collection('expenses').doc();
    const actorName = memberSnap.exists ? (memberSnap.data().nickname || '朋友') : req.user.name;
    const yuanStr = `¥${(amountCents / 100).toFixed(2)}`;

    const batch = db.batch();
    batch.set(expRef, {
      circleId,
      eventId,
      occurrenceKey,
      createdBy: req.user.uid,
      payerMemberId,
      category,
      title,
      amountCents,
      splitMode,
      splitWeights,
      note,
      createdAt: nowTs,
      updatedAt: nowTs,
    });
    batch.set(circleRef.collection('activityLogs').doc(), {
      circleId,
      eventId,
      actorMemberId: req.user.uid,
      actionType: 'expense_added',
      summary: `${actorName} 记了一笔账：${title}（${yuanStr}）`.slice(0, 300),
      createdAt: nowTs,
    });
    await batch.commit();

    return res.status(201).json({ id: expRef.id });
  } catch (err) {
    console.error('Create expense error:', err);
    return res.status(500).json({ error: '添加账单失败，请稍后重试' });
  }
});

// DELETE /api/circles/:circleId/expenses/:expenseId — Delete expense with RBAC & lock check
app.delete('/api/circles/:circleId/expenses/:expenseId', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const expenseId = cleanStr(req.params.expenseId, 128);
    const circleRef = db.collection('circles').doc(circleId);
    const expRef = circleRef.collection('expenses').doc(expenseId);

    const [circleSnap, expSnap] = await Promise.all([circleRef.get(), expRef.get()]);
    if (!circleSnap.exists) return res.status(404).json({ error: '圈子不存在' });
    const circle = circleSnap.data();
    const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
    const adminIds = Array.isArray(circle.adminIds) ? circle.adminIds : [];
    if (!memberIds.includes(req.user.uid)) return res.status(403).json({ error: '你不是该圈子成员' });
    if (!expSnap.exists) return res.status(404).json({ error: '账单记录不存在' });

    const exp = expSnap.data();
    const isAdmin = adminIds.includes(req.user.uid);
    if (!isAdmin) {
      if (exp.createdBy !== req.user.uid && exp.payerMemberId !== req.user.uid) {
        return res.status(403).json({ error: '仅记录人、垫付人或管理员可删除' });
      }
      const evSnap = await circleRef.collection('events').doc(exp.eventId).get();
      if (!evSnap.exists || evSnap.data().aaLocked === true) {
        return res.status(403).json({ error: 'AA 账单已锁定，无法删除' });
      }
    }

    await expRef.delete();
    return res.json({ ok: true });
  } catch (err) {
    console.error('Delete expense error:', err);
    return res.status(500).json({ error: '删除账单失败，请稍后重试' });
  }
});

// POST /api/circles/:circleId/settlements — Transactional two-party settlement state machine
app.post('/api/circles/:circleId/settlements', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const eventId = cleanStr(req.body?.eventId, 128);
    const occurrenceKey = cleanStr(req.body?.occurrenceKey, 20);
    const fromMemberId = cleanStr(req.body?.fromMemberId, 128);
    const toMemberId = cleanStr(req.body?.toMemberId, 128);
    const amountCents = Number(req.body?.amountCents);
    const nextStatus = cleanStr(req.body?.nextStatus, 20);

    if (!circleId || !eventId || !OCCURRENCE_KEY_RE.test(occurrenceKey)) {
      return res.status(400).json({ error: '活动或期次参数无效' });
    }
    if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
      return res.status(400).json({ error: '付款人与收款人无效' });
    }
    if (!SETTLEMENT_STATUSES.has(nextStatus)) {
      return res.status(400).json({ error: '无效的结算状态' });
    }
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 100000000) {
      return res.status(400).json({ error: '结算金额无效' });
    }

    const circleRef = db.collection('circles').doc(circleId);
    const eventRef = circleRef.collection('events').doc(eventId);
    const docId = `${eventId}_${occurrenceKey}_${fromMemberId}_${toMemberId}`;
    const settleRef = circleRef.collection('settlements').doc(docId);
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const [circleSnap, eventSnap, settleSnap] = await Promise.all([
        tx.get(circleRef),
        tx.get(eventRef),
        tx.get(settleRef),
      ]);
      if (!circleSnap.exists) return { status: 404, error: '圈子不存在' };
      const circle = circleSnap.data();
      const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
      const adminIds = Array.isArray(circle.adminIds) ? circle.adminIds : [];
      if (!memberIds.includes(req.user.uid)) return { status: 403, error: '你不是该圈子成员' };
      if (!memberIds.includes(fromMemberId) || !memberIds.includes(toMemberId)) {
        return { status: 400, error: '付款人或收款人不是圈内成员' };
      }
      if (!eventSnap.exists) return { status: 404, error: '活动不存在' };

      const isAdmin = adminIds.includes(req.user.uid);
      if (!isAdmin) {
        if (!settleSnap.exists) {
          if (fromMemberId !== req.user.uid || nextStatus !== 'sent') {
            return { status: 403, error: '需由付款人先标记已转出' };
          }
        } else {
          const existing = settleSnap.data();
          const canSend =
            fromMemberId === req.user.uid &&
            existing.status === 'pending' &&
            nextStatus === 'sent' &&
            amountCents === existing.amountCents;
          const canConfirm =
            toMemberId === req.user.uid &&
            existing.status === 'sent' &&
            nextStatus === 'confirmed' &&
            amountCents === existing.amountCents;
          if (!canSend && !canConfirm) {
            return { status: 403, error: '无权执行该结算状态变更或金额不匹配' };
          }
        }
      }

      tx.set(settleRef, {
        circleId,
        eventId,
        occurrenceKey,
        fromMemberId,
        toMemberId,
        amountCents,
        status: nextStatus,
        updatedAt: nowTs,
      });
      return { status: 200, ok: true, settlementStatus: nextStatus };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (err) {
    console.error('Settlement update error:', err);
    return res.status(500).json({ error: '结算状态更新失败，请稍后重试' });
  }
});

// Serve static Vite build
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir, { index: false }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not Found' });
  }
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    return res.sendFile(indexHtml);
  }
  return res.status(503).send('应用正在构建中，请稍候...');
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
app.listen(port, host, () => {
  console.log(`GatherBoard server listening on http://localhost:${port}`);
});
