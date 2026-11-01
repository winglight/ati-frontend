import { useAuthenticatedScope } from '../hooks/useAuthenticatedScope';
import { useEffect, useRef } from 'react';
import type { ManagedServiceStatusListResponse, SystemInfoResponse } from '@services/systemApi';
import { isAuthenticationFailureCloseEvent, subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import {
  hydrateManagedServiceStatuses,
  hydrateSystemInfo
} from '@store/slices/systemSlice';
import {
  hydrateLicenseSnapshot,
  licenseRealtimeFailed,
  licenseRealtimeRequested
} from '@store/slices/licenseSlice';
import { hydrateCurrentUser } from '@store/slices/authSlice';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import type { LicenseSnapshot } from '@services/licenseApi';
import { mapSessionUserPayload } from '@services/authApi';
import { mapBrokerSwitchOperation } from '@services/brokerRuntimeApi';
import { hydrateBrokerRuntimeEvent } from '@store/slices/brokerRuntimeSlice';
import { addToast } from '@store/slices/toastSlice';
import { brokerSwitchToast, loadBrokerRuntime } from '@store/thunks/brokerRuntime';
import i18n from '@i18n';
import { BROKER_SWITCH_TOPICS } from '@services/brokerRuntimeEvents';

interface RealtimeEnvelope {
  type?: string;
  event?: string;
  payload?: unknown;
  message?: string;
}

const BROKER_SWITCH_UI_ENABLED = (() => {
  try {
    return import.meta.env.VITE_BROKER_ADAPTER_SWITCH_UI_ENABLED === 'true';
  } catch {
    return false;
  }
})();

function AppRealtimeBootstrap() {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const { scopeKey } = useAuthenticatedScope();
  const tokenRef = useRef<string | null>(token);
  const brokerToastKeysRef = useRef<Set<string>>(new Set());
  const allowAnonymous = isAnonymousAccessAllowed();
  const consentStatus = useAppSelector((state) => state.auth.consentStatus);
  const canConnect = allowAnonymous || (Boolean(token) && consentStatus === 'accepted');

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    if (canConnect) {
      dispatch(licenseRealtimeRequested());
    }
  }, [canConnect, dispatch]);

  useEffect(() => {
    if (!canConnect) {
      return;
    }

    brokerToastKeysRef.current.clear();
    let disposed = false;
    let handle: WebSocketSubscription | null = null;

    const handleMessage = (raw: string) => {
      let envelope: RealtimeEnvelope;
      try {
        envelope = JSON.parse(raw) as RealtimeEnvelope;
      } catch {
        return;
      }

      if (envelope.type !== 'event') {
        return;
      }

      if (envelope.event === 'system.info') {
        dispatch(hydrateSystemInfo(envelope.payload as SystemInfoResponse));
        return;
      }

      if (envelope.event === 'services.status') {
        dispatch(hydrateManagedServiceStatuses(envelope.payload as ManagedServiceStatusListResponse));
        return;
      }

      if (envelope.event === 'license.snapshot') {
        dispatch(hydrateLicenseSnapshot(envelope.payload as LicenseSnapshot));
        return;
      }

      if (envelope.event === 'auth.current') {
        const user = mapSessionUserPayload(envelope.payload);
        if (user) {
          dispatch(hydrateCurrentUser(user));
        }
        return;
      }

      if (
        BROKER_SWITCH_UI_ENABLED &&
        envelope.event &&
        BROKER_SWITCH_TOPICS.some((topic) => topic === envelope.event)
      ) {
        const operation = mapBrokerSwitchOperation(envelope.payload);
        if (!operation) {
          return;
        }
        dispatch(hydrateBrokerRuntimeEvent({ event: envelope.event, operation }));
        if (envelope.event === 'broker.adapter.switch.restarting') {
          const progressKey = `${operation.operationId}:progress`;
          if (!brokerToastKeysRef.current.has(progressKey)) {
            brokerToastKeysRef.current.add(progressKey);
            dispatch(
              addToast({
                message: i18n.t('topbar.broker_switch.toast.switching', {
                  adapter: operation.targetAdapterId
                }),
                variant: 'info',
                duration: 5000,
                preventDuplicates: true
              })
            );
          }
        }
        if (
          ['broker.adapter.switch.blocked', 'broker.adapter.switch.completed', 'broker.adapter.switch.failed'].includes(
            envelope.event
          )
        ) {
          const toastKey = `${operation.operationId}:${operation.transitionSequence}:${envelope.event}`;
          if (!brokerToastKeysRef.current.has(toastKey)) {
            brokerToastKeysRef.current.add(toastKey);
            const toast = brokerSwitchToast(operation);
            if (toast) dispatch(toast);
          }
        }
      }
    };

    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => tokenRef.current ?? (allowAnonymous ? 'anonymous' : null),
      onOpen: () => {
        if (disposed) {
          return;
        }
        dispatch(licenseRealtimeRequested());
        const topics = ['auth.current', 'system.info', 'services.status', 'license.snapshot'];
        if (BROKER_SWITCH_UI_ENABLED) {
          topics.push(...BROKER_SWITCH_TOPICS);
          void dispatch(loadBrokerRuntime());
        }
        handle?.send({
          action: 'subscribe',
          topics
        });
      },
      onMessage: handleMessage,
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(dispatch);
          return;
        }
        dispatch(licenseRealtimeFailed('授权状态实时连接已断开，正在重连'));
      },
      onError: () => {
        dispatch(licenseRealtimeFailed('无法接收授权状态推送，正在重连'));
      }
    });

    return () => {
      disposed = true;
      handle?.dispose();
    };
  }, [allowAnonymous, canConnect, dispatch, scopeKey]);

  return null;
}

export default AppRealtimeBootstrap;

