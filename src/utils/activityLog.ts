import { collection, doc, serverTimestamp, type WriteBatch } from 'firebase/firestore';
import { db } from '../firebase';

export function addActivityLogToBatch(
  batch: WriteBatch,
  params: {
    circleId: string;
    actorMemberId: string;
    actionType: string;
    summary: string;
    eventId?: string;
    targetId?: string;
    deterministicId?: string;
  }
): string {
  const colRef = collection(db, `circles/${params.circleId}/activityLogs`);
  const logRef = params.deterministicId ? doc(colRef, params.deterministicId) : doc(colRef);
  batch.set(logRef, {
    circleId: params.circleId,
    eventId: params.eventId || '',
    actorMemberId: params.actorMemberId,
    actionType: params.actionType.slice(0, 40),
    summary: params.summary.slice(0, 300),
    ...(params.targetId ? { targetId: params.targetId } : {}),
    createdAt: serverTimestamp(),
  });
  return logRef.id;
}
