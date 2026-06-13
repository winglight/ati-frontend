import { useEffect, useRef } from 'react';
import type { LicenseSnapshot } from '@services/licenseApi';
import type { ManagedServiceStatusListResponse, SystemInfoResponse } from '@services/systemApi';
import { isAuthenticationFailureCloseEvent, subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import {
  hydrateLicenseSnapshot,
  licenseRealtimeFailed,
  licenseRealtimeRequested
} from '@store/slices/licenseSlice';
import {
  hydrateManagedServiceStatuses,
  hydrateSystemInfo
} from '@store/slices/systemSlice';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import { loadLicenseSnapshot } from '@store/thunks/license';

interface RealtimeEnvelope {
  type?: string;
  event?: string;
  payload?: unknown;
  message?: string;
}

function AppRealtimeBootstrap() {
  const dispatch = useAppDispatch();
  const token = useAppSelector((state) => state.auth.token);
  const authStatus = useAppSelector((state) => state.auth.status);
  const licenseStatus = useAppSelector((state) => state.license.status);
  const licenseSnapshot = useAppSelector((state) => state.license.snapshot);
  const tokenRef = useRef<string | null>(token);
  const fallbackTimerRef = useRef<number | null>(null);
  const allowAnonymous = isAnonymousAccessAllowed();
  const canConnect = allowAnonymous || (authStatus === 'authenticated' && Boolean(token));

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    if (!canConnect) {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      return;
    }

    if (!licenseSnapshot && licenseStatus === 'idle') {
      dispatch(licenseRealtimeRequested());
    }

    let disposed = false;
    let handle: WebSocketSubscription | null = null;

    const clearFallbackTimer = () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };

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

      if (envelope.event === 'license.snapshot') {
        clearFallbackTimer();
        dispatch(hydrateLicenseSnapshot(envelope.payload as LicenseSnapshot));
        return;
      }

      if (envelope.event === 'system.info') {
        dispatch(hydrateSystemInfo(envelope.payload as SystemInfoResponse));
        return;
      }

      if (envelope.event === 'services.status') {
        dispatch(hydrateManagedServiceStatuses(envelope.payload as ManagedServiceStatusListResponse));
      }
    };

    handle = subscribeWebSocket({
      name: 'ws',
      tokenProvider: () => tokenRef.current ?? (allowAnonymous ? 'anonymous' : null),
      onOpen: () => {
        if (disposed) {
          return;
        }
        handle?.send({
          action: 'subscribe',
          topics: ['license.snapshot', 'system.info', 'services.status']
        });
      },
      onMessage: handleMessage,
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(dispatch);
          return;
        }
        if (!disposed && !licenseSnapshot) {
          dispatch(licenseRealtimeFailed('授权推送通道已断开，已切换到回退加载'));
        }
      },
      onError: () => {
        if (!disposed && !licenseSnapshot) {
          dispatch(licenseRealtimeFailed('授权推送通道异常，已切换到回退加载'));
        }
      }
    });

    if (!licenseSnapshot) {
      fallbackTimerRef.current = window.setTimeout(() => {
        if (disposed) {
          return;
        }
        void dispatch(loadLicenseSnapshot());
      }, 2500);
    }

    return () => {
      disposed = true;
      clearFallbackTimer();
      handle?.dispose();
    };
  }, [allowAnonymous, authStatus, canConnect, dispatch, licenseSnapshot, licenseStatus]);

  return null;
}

export default AppRealtimeBootstrap;
