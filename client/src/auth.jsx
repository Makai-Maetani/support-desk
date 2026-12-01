import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';
import { connectSocket, disconnectSocket } from './socket.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: Boolean(getToken()), user: null, org: null });
  const [slow, setSlow] = useState(false);

  const logout = useCallback(() => {
    setToken(null);
    disconnectSocket();
    setState({ loading: false, user: null, org: null });
  }, []);

  const loadMe = useCallback(async () => {
    const { user, org } = await api('/auth/me');
    setState({ loading: false, user, org });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    // Free hosting sleeps when idle, so the very first request can take a while.
    const timer = setTimeout(() => setSlow(true), 3500);
    loadMe().catch((err) => { if (err.status === 401) logout(); else setState({ loading: false, user: null, org: null }); }).finally(() => clearTimeout(timer));
    return () => clearTimeout(timer);
  }, [loadMe, logout]);

  useEffect(() => { if (state.user) connectSocket(); }, [state.user]);

  // Every sign-in style endpoint (login, register, reset, customer signup) returns { token, user }.
  const acceptSession = useCallback(async (data) => {
    setToken(data.token);
    await loadMe();
    return data.user;
  }, [loadMe]);

  const value = useMemo(() => ({ ...state, logout, acceptSession, refresh: loadMe }), [state, logout, acceptSession, loadMe]);

  if (state.loading) {
    return (
      <div className="center-screen">
        <div className="spinner" aria-label="Loading" />
        {slow && <p className="small" style={{ maxWidth: 360 }}>Waking the server up. The free hosting plan sleeps when nobody is using it, so the first load can take up to a minute.</p>}
      </div>
    );
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
