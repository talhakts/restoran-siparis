import { describe, expect, it } from 'vitest';
import { WsHub, type WsSocketLike } from './ws-hub.js';

function createMockSocket(readyState = 1, shouldThrow = false) {
  const messages: string[] = [];
  const socket: WsSocketLike = {
    readyState,
    send(data: string) {
      if (shouldThrow) {
        throw new Error('Socket write failed');
      }
      messages.push(data);
    },
  };
  return { socket, messages };
}

describe('WsHub', () => {
  it('isolates broadcasts per businessId', () => {
    const hub = new WsHub();
    const clientA = createMockSocket(1);
    const clientB = createMockSocket(1);

    hub.subscribe('biz-a', clientA.socket);
    hub.subscribe('biz-b', clientB.socket);

    hub.broadcast('biz-a', 'order.updated', { orderId: 'ord-1' });

    expect(clientA.messages).toHaveLength(1);
    expect(clientB.messages).toHaveLength(0);

    const parsed = JSON.parse(clientA.messages[0]!);
    expect(parsed.type).toBe('order.updated');
    expect(parsed.businessId).toBe('biz-a');
    expect(parsed.payload).toEqual({ orderId: 'ord-1' });
  });

  it('cleans up closed and failing sockets on broadcast', () => {
    const hub = new WsHub();
    const openClient = createMockSocket(1);
    const closedClient = createMockSocket(3);
    const failingClient = createMockSocket(1, true);

    hub.subscribe('biz-1', openClient.socket);
    hub.subscribe('biz-1', closedClient.socket);
    hub.subscribe('biz-1', failingClient.socket);

    expect(hub.clientCount('biz-1')).toBe(3);

    hub.broadcast('biz-1', 'payment.recorded', { paymentId: 'pay-1' });

    expect(openClient.messages).toHaveLength(1);
    expect(closedClient.messages).toHaveLength(0);
    expect(hub.clientCount('biz-1')).toBe(1);
  });
});
