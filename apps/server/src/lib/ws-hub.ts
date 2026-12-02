export interface WsSocketLike {
  readyState: number;
  send(data: string): void;
  close?: (code?: number, reason?: string) => void;
}

const WS_OPEN_STATE = 1;

export interface WsBroadcastEvent {
  type: string;
  businessId: string;
  timestamp: number;
  payload: Record<string, unknown>;
}

/**
 * Manages active WebSocket subscribers isolated per businessId,
 * with per-user tracking to enforce single-device sessions.
 */
export class WsHub {
  private readonly clientsByBusiness = new Map<string, Set<WsSocketLike>>();
  private readonly socketsByUser = new Map<string, Set<WsSocketLike>>();

  subscribe(businessId: string, socket: WsSocketLike, userId?: string): void {
    let sockets = this.clientsByBusiness.get(businessId);
    if (!sockets) {
      sockets = new Set();
      this.clientsByBusiness.set(businessId, sockets);
    }
    sockets.add(socket);

    if (userId) {
      let userSockets = this.socketsByUser.get(userId);
      if (!userSockets) {
        userSockets = new Set();
        this.socketsByUser.set(userId, userSockets);
      }
      userSockets.add(socket);
    }
  }

  unsubscribe(businessId: string, socket: WsSocketLike, userId?: string): void {
    const sockets = this.clientsByBusiness.get(businessId);
    if (sockets) {
      sockets.delete(socket);
      if (sockets.size === 0) {
        this.clientsByBusiness.delete(businessId);
      }
    }

    if (userId) {
      const userSockets = this.socketsByUser.get(userId);
      if (userSockets) {
        userSockets.delete(socket);
        if (userSockets.size === 0) {
          this.socketsByUser.delete(userId);
        }
      }
    }
  }

  /**
   * Immediately closes any active WebSocket connections for a user
   * when they log in from another device or log out.
   */
  disconnectUser(
    businessId: string,
    userId: string,
    code = 4001,
    reason = 'SESSION_REPLACED',
  ): void {
    const userSockets = this.socketsByUser.get(userId);
    if (!userSockets || userSockets.size === 0) {
      return;
    }

    for (const socket of [...userSockets]) {
      this.unsubscribe(businessId, socket, userId);
      try {
        socket.close?.(code, reason);
      } catch {
        // Ignore close errors
      }
    }
  }

  broadcast(
    businessId: string,
    type: string,
    payload: Record<string, unknown>,
  ): void {
    const sockets = this.clientsByBusiness.get(businessId);
    if (!sockets || sockets.size === 0) {
      return;
    }

    const message = JSON.stringify({
      type,
      businessId,
      timestamp: Date.now(),
      payload,
    } satisfies WsBroadcastEvent);

    for (const socket of sockets) {
      if (socket.readyState !== WS_OPEN_STATE) {
        this.unsubscribe(businessId, socket);
        continue;
      }

      try {
        socket.send(message);
      } catch {
        this.unsubscribe(businessId, socket);
      }
    }
  }

  clientCount(businessId: string): number {
    return this.clientsByBusiness.get(businessId)?.size ?? 0;
  }
}
