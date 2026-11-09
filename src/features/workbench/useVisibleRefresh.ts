import { useEffect, useRef, useState } from 'react';
import { subscribeWebSocket } from '@services/websocketHub';
import { useAuthenticatedScope } from '../../hooks/useAuthenticatedScope';

/** Invalidates a visible projection on domain events or one reconnect; never schedules reads. */
export function useVisibleRefresh(enabled: boolean, topics: string[]) {
  const {scopeKey, getToken} = useAuthenticatedScope();
  const [revision, setRevision] = useState(0);
  const topicsKey = JSON.stringify(topics);
  const latestTopics = useRef(topics);
  latestTopics.current = topics;
  useEffect(() => {
    if (!enabled || !scopeKey) return;
    let active = true, queued = false, opened = false;
    const invalidate = () => {
      if (queued || !active) return;
      queued = true;
      queueMicrotask(() => {queued = false; if (active) setRevision((value) => value + 1);});
    };
    const subscription = subscribeWebSocket({name: `visible-projection:${topicsKey}`, path: '/ws/events', tokenProvider: getToken,
      onOpen: () => {subscription.send({action: 'subscribe', topics: latestTopics.current}); if(opened) invalidate(); opened = true;},
      onMessage: (raw) => {try {const event = JSON.parse(raw); if(event.type === 'event' && latestTopics.current.includes(event.event)) invalidate();} catch { /* Ignore protocol noise. */ }}
    });
    return () => {active = false; subscription.dispose();};
  }, [enabled, scopeKey, getToken, topicsKey]);
  return revision;
}
