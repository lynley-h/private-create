import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';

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

function isValidDocId(val) {
  return (
    typeof val === 'string' &&
    val.length >= 1 &&
    val.length <= 128 &&
    val !== '.' &&
    val !== '..' &&
    !val.includes('/')
  );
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
    carpoolEnabled: true,
    checklistEnabled: true,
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
    carpoolEnabled: false,
    checklistEnabled: false,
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
    carpoolEnabled: true,
    checklistEnabled: true,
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

async function migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs) {
  const secretRef = circleRef.collection('adminSecrets').doc('invite');
  const secretSnap = await tx.get(secretRef);
  if (secretSnap.exists) {
    const secret = secretSnap.data();
    if ('inviteCode' in circle || 'inviteEnabled' in circle) {
      tx.update(circleRef, {
        inviteCode: FieldValue.delete(),
        inviteEnabled: FieldValue.delete(),
      });
    }
    return secret;
  }
  if (typeof circle.inviteCode === 'string' && circle.inviteCode) {
    const secret = {
      inviteCode: circle.inviteCode,
      inviteEnabled: circle.inviteEnabled !== false,
      updatedAt: nowTs,
    };
    tx.set(secretRef, secret);
    tx.update(circleRef, {
      inviteCode: FieldValue.delete(),
      inviteEnabled: FieldValue.delete(),
    });
    return secret;
  }
  if ('inviteCode' in circle || 'inviteEnabled' in circle) {
    tx.update(circleRef, {
      inviteCode: FieldValue.delete(),
      inviteEnabled: FieldValue.delete(),
    });
  }
  return null;
}

async function migrateLegacyCircleInvites() {
  const maxAttempts = 3;
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const nowTs = Timestamp.now();
      let lastDoc = null;
      while (true) {
        let query = db.collection('circles').orderBy(FieldPath.documentId()).limit(200);
        if (lastDoc) query = query.startAfter(lastDoc);
        const snap = await query.get();
        if (snap.empty) break;
        for (const d of snap.docs) {
          const data = d.data();
          if ('inviteCode' in data || 'inviteEnabled' in data) {
            await db.runTransaction(async (tx) => {
              const fresh = await tx.get(d.ref);
              if (!fresh.exists) return;
              await migrateCircleInviteIfNeeded(tx, d.ref, fresh.data(), nowTs);
            });
          }
        }
        if (snap.size < 200) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }

      // Post-migration verification scan
      let verifyLastDoc = null;
      while (true) {
        let vQuery = db.collection('circles').orderBy(FieldPath.documentId()).limit(200);
        if (verifyLastDoc) vQuery = vQuery.startAfter(verifyLastDoc);
        const vSnap = await vQuery.get();
        if (vSnap.empty) break;
        for (const d of vSnap.docs) {
          const data = d.data();
          if ('inviteCode' in data || 'inviteEnabled' in data) {
            throw new Error(`Circle ${d.id} still retains legacy root invite fields after migration`);
          }
        }
        if (vSnap.size < 200) break;
        verifyLastDoc = vSnap.docs[vSnap.docs.length - 1];
      }
      return;
    } catch (err) {
      lastErr = err;
      console.error(`Legacy invite migration attempt ${attempt}/${maxAttempts} failed:`, err);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  throw lastErr || new Error('Legacy invite migration failed');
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
    if (!invite.enabled || !isValidDocId(invite.circleId)) {
      return res.status(403).json({ valid: false, error: '该邀请口令已被圈主停用' });
    }

    const circleRef = db.collection('circles').doc(invite.circleId);
    const nowTs = Timestamp.now();
    const preview = await db.runTransaction(async (tx) => {
      const circleSnap = await tx.get(circleRef);
      if (!circleSnap.exists) {
        return { status: 404, error: '对应圈子不存在' };
      }
      const circle = circleSnap.data();
      const secret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
      if (!secret || secret.inviteEnabled === false || secret.inviteCode !== rawCode) {
        return { status: 403, error: '该邀请口令已失效或停用' };
      }
      return {
        status: 200,
        circleName: circle.name,
        memberCount: Array.isArray(circle.memberIds) ? circle.memberIds.length : 0,
      };
    });

    if (preview.error) {
      return res.status(preview.status).json({ valid: false, error: preview.error });
    }
    return res.json({
      valid: true,
      inviteCode: rawCode,
      circleName: preview.circleName,
      memberCount: preview.memberCount,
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
        ownerId: req.user.uid,
        adminIds: [req.user.uid],
        memberIds: [req.user.uid],
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      tx.set(circleRef.collection('adminSecrets').doc('invite'), {
        inviteCode,
        inviteEnabled: true,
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

// GET /api/circles/:circleId/invite — admin-only invite secret fetch & lazy migration
app.get('/api/circles/:circleId/invite', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    if (!isValidDocId(circleId)) return res.status(400).json({ error: '圈子 ID 无效' });
    const circleRef = db.collection('circles').doc(circleId);
    const nowTs = Timestamp.now();
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(circleRef);
      if (!snap.exists) return { status: 404, error: '圈子不存在' };
      const circle = snap.data();
      if (
        !Array.isArray(circle.memberIds) ||
        !circle.memberIds.includes(req.user.uid) ||
        !Array.isArray(circle.adminIds) ||
        !circle.adminIds.includes(req.user.uid)
      ) {
        return { status: 403, error: '仅圈主或协管员可查看邀请口令' };
      }
      const secret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
      if (!secret) return { status: 404, error: '未找到邀请口令，请圈主点击重置生成' };
      return {
        status: 200,
        inviteCode: secret.inviteCode,
        inviteEnabled: secret.inviteEnabled !== false,
      };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({
      inviteCode: result.inviteCode,
      inviteEnabled: result.inviteEnabled,
    });
  } catch (err) {
    console.error('Get invite secret error:', err);
    return res.status(500).json({ error: '获取邀请口令失败，请稍后重试' });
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
      const memberRef = circleRef.collection('members').doc(req.user.uid);
      const memberSnap = await tx.get(memberRef);

      if (memberSnap.exists && memberSnap.data().isRemoved === true) {
        return { status: 403, error: '你已被移出该圈子，如需重新加入请联系圈主恢复准入' };
      }

      const secret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
      if (!secret || secret.inviteEnabled === false || secret.inviteCode !== rawCode) {
        return { status: 403, error: '该邀请口令已失效或停用' };
      }

      const alreadyMember = Array.isArray(circle.memberIds) && circle.memberIds.includes(req.user.uid);

      if (!alreadyMember) {
        tx.update(circleRef, {
          memberIds: FieldValue.arrayUnion(req.user.uid),
          updatedAt: nowTs,
        });
      }

      if (memberSnap.exists) {
        tx.update(memberRef, {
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
    if (!isValidDocId(circleId) || !action) {
      return res.status(400).json({ error: '请求参数不完整' });
    }

    const circleRef = db.collection('circles').doc(circleId);
    const secretRef = circleRef.collection('adminSecrets').doc('invite');
    const nowTs = Timestamp.now();

    if (action === 'reset_invite') {
      const newCode = await allocateUniqueInviteCode();
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(circleRef);
        if (!snap.exists) return { status: 404, error: '圈子不存在' };
        const circle = snap.data();
        if (circle.ownerId !== req.user.uid || !Array.isArray(circle.memberIds) || !circle.memberIds.includes(req.user.uid)) {
          return { status: 403, error: '仅圈主可以重置邀请口令' };
        }
        const existingSecret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
        const oldCode = existingSecret?.inviteCode;
        const enabled = existingSecret ? existingSecret.inviteEnabled !== false : true;
        if (oldCode) {
          tx.delete(db.collection('circleInvites').doc(oldCode));
        }
        tx.set(db.collection('circleInvites').doc(newCode), {
          circleId,
          enabled,
          createdAt: nowTs,
        });
        tx.set(secretRef, {
          inviteCode: newCode,
          inviteEnabled: enabled,
          updatedAt: nowTs,
        });
        tx.update(circleRef, { updatedAt: nowTs });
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

    const rotatedInviteCode = action === 'remove_member' ? await allocateUniqueInviteCode() : '';

    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(circleRef);
      if (!snap.exists) return { status: 404, error: '圈子不存在' };
      const circle = snap.data();
      const isMember = Array.isArray(circle.memberIds) && circle.memberIds.includes(req.user.uid);
      const isOwner = isMember && circle.ownerId === req.user.uid;
      const isAdmin = isMember && Array.isArray(circle.adminIds) && circle.adminIds.includes(req.user.uid);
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
        const existingSecret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
        if (!existingSecret?.inviteCode) {
          return { status: 404, error: '未找到邀请口令，请先重置生成' };
        }
        tx.set(secretRef, {
          inviteCode: existingSecret.inviteCode,
          inviteEnabled: enabled,
          updatedAt: nowTs,
        });
        tx.set(
          db.collection('circleInvites').doc(existingSecret.inviteCode),
          { circleId, enabled, createdAt: nowTs },
          { merge: true }
        );
        tx.update(circleRef, { updatedAt: nowTs });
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
        if (!isValidDocId(targetUid) || targetUid === circle.ownerId) {
          return { status: 400, error: '不能更改圈主角色' };
        }
        if (!Array.isArray(circle.memberIds) || !circle.memberIds.includes(targetUid)) {
          return { status: 404, error: '成员不存在' };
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
        if (!isValidDocId(targetUid) || targetUid === circle.ownerId) {
          return { status: 400, error: '不能移除圈主' };
        }
        const memberRef = circleRef.collection('members').doc(targetUid);
        const memberSnap = await tx.get(memberRef);
        if (!memberSnap.exists) return { status: 404, error: '成员不存在' };
        const targetData = memberSnap.data();
        if (!isOwner && targetData.role === 'co_admin') {
          return { status: 403, error: '协管员不能移除其他协管员' };
        }
        const existingSecret = await migrateCircleInviteIfNeeded(tx, circleRef, circle, nowTs);
        if (existingSecret?.inviteCode) {
          tx.delete(db.collection('circleInvites').doc(existingSecret.inviteCode));
        }
        const enabled = existingSecret ? existingSecret.inviteEnabled !== false : true;
        tx.set(db.collection('circleInvites').doc(rotatedInviteCode), {
          circleId,
          enabled,
          createdAt: nowTs,
        });
        tx.set(secretRef, {
          inviteCode: rotatedInviteCode,
          inviteEnabled: enabled,
          updatedAt: nowTs,
        });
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
          summary: `移除了成员「${targetData.nickname || '成员'}」并自动轮换了邀请口令`,
          createdAt: nowTs,
        });
        return { status: 200, ok: true, inviteCode: rotatedInviteCode };
      }

      if (action === 'unban_member') {
        if (!isOwner) return { status: 403, error: '仅圈主可以解除已移出成员的重入限制' };
        const targetUid = cleanStr(req.body?.targetUid, 128);
        if (!isValidDocId(targetUid) || targetUid === circle.ownerId) {
          return { status: 400, error: '目标成员无效' };
        }
        const memberRef = circleRef.collection('members').doc(targetUid);
        const memberSnap = await tx.get(memberRef);
        if (!memberSnap.exists || memberSnap.data().isRemoved !== true) {
          return { status: 404, error: '该成员不在已移出列表中' };
        }
        const targetName = memberSnap.data().nickname || '成员';
        tx.delete(memberRef);
        tx.set(circleRef.collection('activityLogs').doc(), {
          circleId,
          eventId: '',
          actorMemberId: req.user.uid,
          actionType: 'member_unbanned',
          summary: `解除了「${targetName}」的重入限制`,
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

    if (!isValidDocId(circleId) || !isValidDocId(carpoolId)) {
      return res.status(400).json({ error: '圈子或拼车 ID 无效' });
    }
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
      const adminIds = Array.isArray(circleSnap.data().adminIds) ? circleSnap.data().adminIds : [];
      const isAdmin = adminIds.includes(req.user.uid);
      if (carpool.eventId) {
        const evSnap = await tx.get(circleRef.collection('events').doc(carpool.eventId));
        if (!evSnap.exists) {
          return { status: 404, error: '所属活动不存在或已删除' };
        }
        if (!isAdmin && evSnap.data().status === 'archived') {
          return { status: 403, error: '活动已归档，恢复后可操作拼车' };
        }
        if (!isAdmin && evSnap.data().carpoolEnabled === false) {
          return { status: 403, error: '该活动未开启顺路拼车' };
        }
      }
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

const OCCURRENCE_KEY_RE = /^(once|[0-9]{4}-((0[13578]|1[02])-(0[1-9]|[12][0-9]|3[01])|(0[469]|11)-(0[1-9]|[12][0-9]|30)|02-(0[1-9]|1[0-9]|2[0-8]))|([0-9]{2}(0[48]|[2468][048]|[13579][26])|(0[48]|[2468][048]|[13579][26])00)-02-29)$/;
const EXPENSE_CATEGORIES = new Set(['stay', 'ticket', 'food', 'transport', 'other']);
const SPLIT_MODES = new Set(['all_weighted', 'all_equal', 'custom']);
const SETTLEMENT_STATUSES = new Set(['pending', 'sent', 'confirmed']);

function computeAaTransfers(expenses) {
  const paidMap = new Map();
  const owedMap = new Map();

  for (const exp of expenses) {
    const amount = Math.round(Number(exp.amountCents) || 0);
    if (amount <= 0) continue;

    paidMap.set(exp.payerMemberId, (paidMap.get(exp.payerMemberId) ?? 0) + amount);

    const entries = Object.entries(exp.splitWeights || {})
      .filter(([, w]) => Number(w) > 0)
      .sort(([a], [b]) => a.localeCompare(b));

    if (entries.length === 0) {
      owedMap.set(exp.payerMemberId, (owedMap.get(exp.payerMemberId) ?? 0) + amount);
      continue;
    }

    const totalWeight = entries.reduce((sum, [, w]) => sum + Math.round(Number(w)), 0);
    if (totalWeight <= 0) {
      owedMap.set(exp.payerMemberId, (owedMap.get(exp.payerMemberId) ?? 0) + amount);
      continue;
    }

    let allocated = 0;
    const shares = entries.map(([uid, w]) => {
      const weight = Math.round(Number(w));
      const base = Math.floor((amount * weight) / totalWeight);
      allocated += base;
      return { uid, share: base };
    });

    let remainder = amount - allocated;
    for (let i = 0; i < shares.length && remainder > 0; i += 1) {
      shares[i].share += 1;
      remainder -= 1;
    }

    for (const s of shares) {
      owedMap.set(s.uid, (owedMap.get(s.uid) ?? 0) + s.share);
    }
  }

  const allUids = Array.from(new Set([...paidMap.keys(), ...owedMap.keys()])).sort((a, b) =>
    a.localeCompare(b)
  );
  const balances = allUids.map((uid) => {
    const paidCents = paidMap.get(uid) ?? 0;
    const owedCents = owedMap.get(uid) ?? 0;
    return { memberId: uid, paidCents, owedCents, netCents: paidCents - owedCents };
  });

  const debtors = balances
    .filter((b) => b.netCents < 0)
    .map((b) => ({ uid: b.memberId, amount: -b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.uid.localeCompare(b.uid));

  const creditors = balances
    .filter((b) => b.netCents > 0)
    .map((b) => ({ uid: b.memberId, amount: b.netCents }))
    .sort((a, b) => b.amount - a.amount || a.uid.localeCompare(b.uid));

  const transfers = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const pay = Math.min(debtors[di].amount, creditors[ci].amount);
    if (pay > 0) {
      transfers.push({
        fromMemberId: debtors[di].uid,
        toMemberId: creditors[ci].uid,
        amountCents: pay,
      });
    }
    debtors[di].amount -= pay;
    creditors[ci].amount -= pay;
    if (debtors[di].amount === 0) di += 1;
    if (creditors[ci].amount === 0) ci += 1;
  }
  return transfers;
}

// POST /api/circles/:circleId/expenses — Server-validated AA expense creation
app.post('/api/circles/:circleId/expenses', requireAuth, async (req, res) => {
  try {
    const circleId = cleanStr(req.params.circleId, 128);
    const eventId = cleanStr(req.body?.eventId, 128);
    const occurrenceKey = cleanStr(req.body?.occurrenceKey, 20);
    const payerMemberId = cleanStr(req.body?.payerMemberId, 128);
    const category = cleanStr(req.body?.category, 20);
    const title = cleanStr(req.body?.title, 120);
    const rawAmountCents = req.body?.amountCents;
    const splitMode = cleanStr(req.body?.splitMode, 20);
    const note = cleanStr(req.body?.note, 200);
    const rawWeights = req.body?.splitWeights;

    if (!isValidDocId(circleId) || !isValidDocId(eventId) || !OCCURRENCE_KEY_RE.test(occurrenceKey)) {
      return res.status(400).json({ error: '活动或期次参数无效' });
    }
    if (!isValidDocId(payerMemberId)) {
      return res.status(400).json({ error: '垫付人 ID 无效' });
    }
    if (!title) return res.status(400).json({ error: '请填写消费项目名称' });
    if (!EXPENSE_CATEGORIES.has(category)) return res.status(400).json({ error: '消费分类无效' });
    if (!SPLIT_MODES.has(splitMode)) return res.status(400).json({ error: '分摊方式无效' });
    if (typeof rawAmountCents !== 'number' || !Number.isInteger(rawAmountCents) || rawAmountCents < 1 || rawAmountCents > 100000000) {
      return res.status(400).json({ error: '金额需为 0.01 ~ 1,000,000.00 元之间' });
    }
    const amountCents = rawAmountCents;
    if (!rawWeights || typeof rawWeights !== 'object' || Array.isArray(rawWeights)) {
      return res.status(400).json({ error: '分摊权重格式无效' });
    }
    const weightEntries = Object.entries(rawWeights);
    if (weightEntries.length < 1 || weightEntries.length > 100) {
      return res.status(400).json({ error: '分摊成员数量需在 1 ~ 100 人之间' });
    }
    for (const [uid] of weightEntries) {
      if (!isValidDocId(uid)) {
        return res.status(400).json({ error: '分摊成员 ID 无效' });
      }
    }

    const circleRef = db.collection('circles').doc(circleId);
    const eventRef = circleRef.collection('events').doc(eventId);
    const memberRef = circleRef.collection('members').doc(req.user.uid);
    const expRef = circleRef.collection('expenses').doc();
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const [circleSnap, eventSnap, memberSnap] = await Promise.all([
        tx.get(circleRef),
        tx.get(eventRef),
        tx.get(memberRef),
      ]);

      if (!circleSnap.exists) return { status: 404, error: '圈子不存在' };
      const circle = circleSnap.data();
      const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
      const adminIds = Array.isArray(circle.adminIds) ? circle.adminIds : [];
      if (!memberIds.includes(req.user.uid)) return { status: 403, error: '你不是该圈子成员' };
      if (!memberIds.includes(payerMemberId)) return { status: 400, error: '垫付人必须是当前圈子成员' };
      if (!eventSnap.exists) return { status: 404, error: '活动不存在' };

      const ev = eventSnap.data();
      const matchesOccurrence = ev.timeMode === 'recurring' ? occurrenceKey !== 'once' : occurrenceKey === 'once';
      if (!matchesOccurrence) {
        return { status: 400, error: '期次参数与活动时间模式不匹配' };
      }
      const isAdmin = adminIds.includes(req.user.uid);
      if (!isAdmin && ev.status !== 'active') {
        return { status: 403, error: '活动已归档，恢复后可继续记账' };
      }
      if (!isAdmin && (ev.aaEnabled !== true || ev.aaLocked === true)) {
        return { status: 403, error: ev.aaLocked ? 'AA 账单已锁定，请联系管理员解锁' : '请先开启 AA 账单记账' };
      }

      const memberSet = new Set(memberIds);
      const splitWeights = {};
      for (const [uid, w] of weightEntries) {
        if (!memberSet.has(uid)) {
          return { status: 400, error: '分摊成员包含非圈内成员' };
        }
        if (typeof w !== 'number' || !Number.isInteger(w) || w < 1 || w > 100) {
          return { status: 400, error: '分摊权重需为 1 ~ 100 的整数' };
        }
        splitWeights[uid] = w;
      }

      const actorName = memberSnap.exists ? (memberSnap.data().nickname || '朋友') : req.user.name;
      const yuanStr = `¥${(amountCents / 100).toFixed(2)}`;

      tx.set(expRef, {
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
      tx.set(circleRef.collection('activityLogs').doc(), {
        circleId,
        eventId,
        actorMemberId: req.user.uid,
        actionType: 'expense_added',
        summary: `${actorName} 记了一笔账：${title}（${yuanStr}）`.slice(0, 300),
        createdAt: nowTs,
      });
      return { status: 201, id: expRef.id };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(201).json({ id: result.id });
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
    if (!isValidDocId(circleId) || !isValidDocId(expenseId)) {
      return res.status(400).json({ error: '圈子或账单 ID 无效' });
    }
    const circleRef = db.collection('circles').doc(circleId);
    const expRef = circleRef.collection('expenses').doc(expenseId);
    const memberRef = circleRef.collection('members').doc(req.user.uid);
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const [circleSnap, expSnap, memberSnap] = await Promise.all([
        tx.get(circleRef),
        tx.get(expRef),
        tx.get(memberRef),
      ]);
      if (!circleSnap.exists) return { status: 404, error: '圈子不存在' };
      const circle = circleSnap.data();
      const memberIds = Array.isArray(circle.memberIds) ? circle.memberIds : [];
      const adminIds = Array.isArray(circle.adminIds) ? circle.adminIds : [];
      if (!memberIds.includes(req.user.uid)) return { status: 403, error: '你不是该圈子成员' };
      if (!expSnap.exists) return { status: 404, error: '账单记录不存在' };

      const exp = expSnap.data();
      const isAdmin = adminIds.includes(req.user.uid);
      if (!isAdmin) {
        if (exp.createdBy !== req.user.uid && exp.payerMemberId !== req.user.uid) {
          return { status: 403, error: '仅记录人、垫付人或管理员可删除' };
        }
        const evSnap = await tx.get(circleRef.collection('events').doc(exp.eventId));
        if (!evSnap.exists || evSnap.data().status !== 'active') {
          return { status: 403, error: '活动已归档，无法删除账单' };
        }
        if (evSnap.data().aaEnabled !== true) {
          return { status: 403, error: 'AA 账单已隐藏，请重新开启后再删除账单' };
        }
        if (evSnap.data().aaLocked === true) {
          return { status: 403, error: 'AA 账单已锁定，无法删除' };
        }
      }

      const actorName = memberSnap.exists ? (memberSnap.data().nickname || '朋友') : req.user.name;
      const yuanStr = `¥${((Number(exp.amountCents) || 0) / 100).toFixed(2)}`;
      tx.delete(expRef);
      tx.set(circleRef.collection('activityLogs').doc(), {
        circleId,
        eventId: exp.eventId || '',
        actorMemberId: req.user.uid,
        actionType: 'expense_deleted',
        summary: `${actorName} 删除了一笔账：${exp.title || '支出'}（${yuanStr}）`.slice(0, 300),
        createdAt: nowTs,
      });
      return { status: 200, ok: true };
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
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
    const rawAmountCents = req.body?.amountCents;
    const nextStatus = cleanStr(req.body?.nextStatus, 20);

    if (!isValidDocId(circleId) || !isValidDocId(eventId) || !OCCURRENCE_KEY_RE.test(occurrenceKey)) {
      return res.status(400).json({ error: '活动或期次参数无效' });
    }
    if (!isValidDocId(fromMemberId) || !isValidDocId(toMemberId) || fromMemberId === toMemberId) {
      return res.status(400).json({ error: '付款人与收款人无效' });
    }
    if (!SETTLEMENT_STATUSES.has(nextStatus)) {
      return res.status(400).json({ error: '无效的结算状态' });
    }
    if (typeof rawAmountCents !== 'number' || !Number.isInteger(rawAmountCents) || rawAmountCents < 1 || rawAmountCents > 100000000) {
      return res.status(400).json({ error: '结算金额无效' });
    }
    const amountCents = rawAmountCents;

    const circleRef = db.collection('circles').doc(circleId);
    const eventRef = circleRef.collection('events').doc(eventId);
    const memberRef = circleRef.collection('members').doc(req.user.uid);
    const docId = `${eventId}_${occurrenceKey}_${fromMemberId}_${toMemberId}`;
    const settleRef = circleRef.collection('settlements').doc(docId);
    const nowTs = Timestamp.now();

    const result = await db.runTransaction(async (tx) => {
      const [circleSnap, eventSnap, settleSnap, memberSnap] = await Promise.all([
        tx.get(circleRef),
        tx.get(eventRef),
        tx.get(settleRef),
        tx.get(memberRef),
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

      const ev = eventSnap.data();
      const matchesOccurrence = ev.timeMode === 'recurring' ? occurrenceKey !== 'once' : occurrenceKey === 'once';
      if (!matchesOccurrence) {
        return { status: 400, error: '期次参数与活动时间模式不匹配' };
      }

      const isAdmin = adminIds.includes(req.user.uid);
      if (!isAdmin) {
        if (ev.status !== 'active') {
          return { status: 403, error: '活动已归档，恢复后可操作结算' };
        }
        if ((nextStatus === 'sent' || nextStatus === 'confirmed') && ev.aaEnabled !== true) {
          return { status: 403, error: '请先重新开启 AA 账单记账' };
        }
      }
      const existing = settleSnap.exists ? settleSnap.data() : null;
      if (!existing || existing.status === 'pending') {
        if ((!isAdmin && fromMemberId !== req.user.uid) || nextStatus !== 'sent') {
          return { status: 403, error: '需由付款人先标记已转出' };
        }
        const expSnap = await tx.get(
          circleRef.collection('expenses').where('eventId', '==', eventId)
        );
        const scopedExpenses = expSnap.docs
          .map((d) => d.data())
          .filter((e) => e.occurrenceKey === occurrenceKey);
        const transfers = computeAaTransfers(scopedExpenses);
        const matched = transfers.find(
          (t) =>
            t.fromMemberId === fromMemberId &&
            t.toMemberId === toMemberId &&
            t.amountCents === amountCents
        );
        if (!matched) {
          return { status: 400, error: '结算金额与当前 AA 分摊计算结果不匹配，请刷新后重试' };
        }
      } else {
        const isPayeeOrAdmin = isAdmin || toMemberId === req.user.uid;
        const canConfirm =
          isPayeeOrAdmin &&
          existing.status === 'sent' &&
          nextStatus === 'confirmed' &&
          amountCents === existing.amountCents;
        const canReject =
          isPayeeOrAdmin &&
          (existing.status === 'sent' || (isAdmin && existing.status === 'confirmed')) &&
          nextStatus === 'pending' &&
          amountCents === existing.amountCents;
        if (!canConfirm && !canReject) {
          return { status: 403, error: '无权执行该结算状态变更或金额不匹配' };
        }
      }

      const actorName = memberSnap.exists ? (memberSnap.data().nickname || '朋友') : req.user.name;
      const yuanStr = `¥${(amountCents / 100).toFixed(2)}`;
      const statusLabel = nextStatus === 'confirmed' ? '确认收款' : nextStatus === 'sent' ? '标记已转出' : '退回重核';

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
      tx.set(circleRef.collection('activityLogs').doc(), {
        circleId,
        eventId,
        actorMemberId: req.user.uid,
        actionType: 'settlement_updated',
        summary: `${actorName} 将结算（${yuanStr}）更新为「${statusLabel}」`.slice(0, 300),
        createdAt: nowTs,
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

async function startServer() {
  await migrateLegacyCircleInvites();
  app.listen(port, host, () => {
    console.log(`GatherBoard server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error (legacy invite migration failed):', err);
  process.exit(1);
});
