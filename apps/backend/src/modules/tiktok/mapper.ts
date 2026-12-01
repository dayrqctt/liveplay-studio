import { SourceEventSchema } from '@liveplay/shared-protocol';
import { z } from 'zod';
import { roomIdPattern, type SourceMessage } from './connector.js';

type Event = z.infer<typeof SourceEventSchema>;
type Mapping =
  { event: Event } | { reason: 'missing_identity' | 'unsupported_event' | 'unsupported_response' };

const id = z.string().regex(/^[1-9]\d{0,29}$/);
const commonFields = z.object({
  common: z
    .object({
      msgId: id.optional().catch(undefined),
      createTime: z.string().optional().catch(undefined),
      roomId: id.optional().catch(undefined),
    })
    .optional(),
  user: z.object({ id: id.optional().catch(undefined) }).optional(),
});
const count = z.number().int().min(1).max(1_000_000);
const gifts = z.object({
  giftId: id,
  gift: z.object({ type: z.number().int().nonnegative() }),
  repeatCount: count,
  repeatEnd: z.union([z.literal(0), z.literal(1)]).optional(),
  groupId: id.optional().catch(undefined),
});
const likes = z.object({ count });
const comments = z.object({ content: z.string().min(1).max(2000) });
const member = z.object({ action: z.number().int() });
const subscription = z.object({ subscribingStatus: z.number().int() });
const control = z.object({ action: z.number().int() });

function fromUpstreamTimestamp(value: string | undefined): string | undefined {
  if (value && /^\d{10}(?:\d{3})?$/.test(value)) {
    return new Date(Number(value) * (value.length === 10 ? 1000 : 1)).toISOString();
  }
  return undefined;
}

export function observedStart(roomId: string): Event {
  return {
    source: 'tiktok',
    streamId: roomId,
    sourceEventId: `room-start:${roomId}`,
    eventType: 'stream.start',
    payload: {},
  };
}

export function mapTikTokEvent(message: SourceMessage, roomId: string): Mapping {
  if (!roomIdPattern.test(roomId)) return { reason: 'unsupported_response' };
  const parsed = commonFields.safeParse(message.data);
  if (!parsed.success) return { reason: 'unsupported_response' };
  const { common, user } = parsed.data;
  if (common?.roomId && common.roomId !== roomId) return { reason: 'unsupported_response' };
  const occurredAt = fromUpstreamTimestamp(common?.createTime);
  const identity = {
    source: 'tiktok',
    streamId: roomId,
    ...(common?.msgId ? { sourceEventId: common.msgId } : {}),
    ...(occurredAt ? { occurredAt } : {}),
  };
  if (message.kind === 'streamEnd') {
    const end = control.safeParse(message.data);
    if (!end.success) return { reason: 'unsupported_response' };
    if (end.data.action !== 3) return { reason: 'unsupported_event' };
    return {
      event: {
        ...identity,
        sourceEventId: common?.msgId ?? `room-end:${roomId}`,
        eventType: 'stream.end',
        payload: {},
      },
    };
  }
  if (message.kind === 'gift') {
    const gift = gifts.safeParse(message.data);
    if (!gift.success) return { reason: 'unsupported_response' };
    const { giftId, gift: detail, repeatCount, repeatEnd, groupId } = gift.data;
    if (detail.type === 1) {
      if (!groupId || !user?.id) return { reason: 'missing_identity' };
      if (repeatEnd === undefined) return { reason: 'unsupported_response' };
      return {
        event: {
          ...identity,
          userId: user.id,
          eventType: 'gift',
          payload: {
            mode: 'streak',
            giftId,
            streakId: groupId,
            count: repeatCount,
            final: repeatEnd === 1,
          },
        },
      };
    }
    if (!common?.msgId) return { reason: 'missing_identity' };
    return {
      event: {
        ...identity,
        eventType: 'gift',
        payload: { mode: 'single', giftId, count: repeatCount },
      },
    };
  }
  if (!common?.msgId) return { reason: 'missing_identity' };
  switch (message.kind) {
    case 'like': {
      const like = likes.safeParse(message.data);
      if (!like.success) return { reason: 'unsupported_response' };
      return { event: { ...identity, eventType: 'like', payload: { count: like.data.count } } };
    }
    case 'chat': {
      const comment = comments.safeParse(message.data);
      if (!comment.success) return { reason: 'unsupported_response' };
      return {
        event: { ...identity, eventType: 'comment', payload: { text: comment.data.content } },
      };
    }
    case 'follow':
    case 'share':
      return { event: { ...identity, eventType: message.kind, payload: {} } };
    case 'member': {
      const join = member.safeParse(message.data);
      if (!join.success) return { reason: 'unsupported_response' };
      if (join.data.action !== 1) return { reason: 'unsupported_event' };
      return { event: { ...identity, eventType: 'join', payload: {} } };
    }
    case 'subNotify': {
      const sub = subscription.safeParse(message.data);
      if (!sub.success) return { reason: 'unsupported_response' };
      if (sub.data.subscribingStatus !== 1 && sub.data.subscribingStatus !== 2)
        return { reason: 'unsupported_event' };
      return { event: { ...identity, eventType: 'subscribe', payload: {} } };
    }
    default:
      return { reason: 'unsupported_event' };
  }
}
