import { Server } from 'socket.io';
import { config } from './config.js';
import { verifyToken, loadUser, isStaff } from './auth.js';

let io = null;

// Rooms:  org:<id>:staff  (every agent/admin in an org)   user:<id>  (one person, used for customers)
export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: [config.clientUrl, 'http://localhost:5173'], credentials: true },
  });

  io.use(async (socket, next) => {
    const payload = verifyToken(socket.handshake.auth?.token || '');
    if (!payload || payload.purpose) return next(new Error('unauthorized'));
    const user = await loadUser(payload.sub);
    if (!user || !user.is_active) return next(new Error('unauthorized'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    socket.join(`user:${user.id}`);
    if (isStaff(user)) socket.join(`org:${user.org_id}:staff`);
  });
  return io;
}

export const emitStaff = (orgId, event, payload) => io?.to(`org:${orgId}:staff`).emit(event, payload);
export const emitUser = (userId, event, payload) => io?.to(`user:${userId}`).emit(event, payload);
