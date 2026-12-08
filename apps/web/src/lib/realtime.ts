'use client';

import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL, getApiAccessToken } from './api-client';

function resolveSocketOrigin(): string | null {
  try {
    return new URL(API_BASE_URL).origin;
  } catch {
    if (typeof window !== 'undefined') {
      const host = window.location.hostname;
      if (host === 'localhost' || host === '127.0.0.1') {
        return 'http://localhost:4000';
      }
      // Relative API URL in a deployed build: the web server proxies /socket.io to the API.
      return window.location.origin;
    }
    return null;
  }
}

export function useBranchRealtime(
  branchId: string | undefined,
  events: string[],
  onEvent: (eventName: string, payload: unknown) => void,
): void {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const eventKey = events.join('|');

  useEffect(() => {
    const token = getApiAccessToken();
    const origin = resolveSocketOrigin();
    if (!branchId || !token || !origin) return;

    const socket: Socket = io(`${origin}/realtime`, {
      auth: { token, branchId },
      withCredentials: true,
      reconnectionDelay: 1500,
    });

    const eventList = eventKey.split('|').filter(Boolean);
    for (const evt of eventList) {
      socket.on(evt, (payload: unknown) => {
        onEventRef.current(evt, payload);
      });
    }

    return () => {
      socket.disconnect();
    };
  }, [branchId, eventKey]);
}
