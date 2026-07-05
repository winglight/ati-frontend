import { useEffect, useRef } from 'react';
import type { ManagedServiceStatusListResponse, SystemInfoResponse } from '@services/systemApi';
import { isAuthenticationFailureCloseEvent, subscribeWebSocket, type WebSocketSubscription } from '@services/websocketHub';
import { recoverStoredSessionOrLogout } from '@store/authRecovery';
import {
  hydrateManagedServiceStatuses,
  hydrateSystemInfo
} from '@store/slices/systemSlice';
import { hydrateLicenseSnapshot } from '@store/slices/licenseSlice';
import { loadLicenseSnapshot } from '@store/thunks/license';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { isAnonymousAccessAllowed } from '@store/publicSession';
import type { LicenseSnapshot } from '@services/licenseApi';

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
  const activationRequired = useAppSelector((state) => Boolean(state.license.snapshot?.activation_required));
  const tokenRef = useRef<string | null>(token);
  const allowAnonymous = isAnonymousAccessAllowed();
  const canConnect = allowAnonymous || (authStatus === 'authenticated' && Boolean(token));

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    if (canConnect && licenseStatus === 'idle') {
      void dispatch(loadLicenseSnapshot());
    }
  }, [canConnect, dispatch, licenseStatus]);

  useEffect(() => {
    if (!canConnect || activationRequired) {
      return;
    }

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
          topics: ['system.info', 'services.status', 'license.snapshot']
        });
      },
      onMessage: handleMessage,
      onClose: (event) => {
        if (isAuthenticationFailureCloseEvent(event)) {
          recoverStoredSessionOrLogout(dispatch);
          return;
        }
      }
    });

    return () => {
      disposed = true;
      handle?.dispose();
    };
  }, [activationRequired, allowAnonymous, authStatus, canConnect, dispatch]);

  return null;
}

export default AppRealtimeBootstrap;
