import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { env } from "./config.js";
import { verifyAccess } from "./http.js";
import { Notification, User } from "./models.js";

let io: Server;

export function initRealtime(server: HttpServer) {
  io = new Server(server, { cors: { origin: env.CLIENT_ORIGIN } });
  io.use(async (socket, next) => {
    try {
      const claims = verifyAccess(socket.handshake.auth.token);
      const user = await User.findById(claims.sub);
      if (user?.tokenVersion !== claims.v) throw new Error();
      socket.join(`user:${claims.sub}`);
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });
}

/** Disconnects sockets and closes the HTTP server they are attached to. */
export const closeRealtime = () => io.close();

export function push(userIds: unknown[], event: "tx" | "sync" | "notification", payload: unknown = {}) {
  for (const id of new Set(userIds.map(String))) io?.to(`user:${id}`).emit(event, payload);
}

type Pref = "txAlerts" | "milestones" | "disputes" | "proposals";

export async function notify(userIds: unknown[], pref: Pref, title: string, body: string, link: string) {
  const users = await User.find({ _id: { $in: userIds }, [`prefs.${pref}`]: true }, "_id");
  for (const u of users) {
    const n = await Notification.create({ userId: u._id, type: pref, title, body, link });
    push([u._id], "notification", n);
  }
}
