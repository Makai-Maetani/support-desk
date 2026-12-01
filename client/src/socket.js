import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { API_BASE, getToken } from './api.js';

let socket = null;

export function connectSocket() {
  if (!socket) {
    socket = io(API_BASE || undefined, { auth: (cb) => cb({ token: getToken() }), transports: ['websocket', 'polling'] });
  }
  return socket;
}
export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

// Subscribe to a realtime event for as long as the component is mounted.
export function useSocket(event, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const s = connectSocket();
    const fn = (...args) => ref.current(...args);
    s.on(event, fn);
    return () => s.off(event, fn);
  }, [event]);
}
