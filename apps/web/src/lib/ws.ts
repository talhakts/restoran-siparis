import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { buildWsUrl } from './server-url';

export type WsConnectionStatus = 'connected' | 'reconnecting' | 'disconnected';

interface WsEventMessage {
  type: string;
  payload?: Record<string, unknown>;
}

/**
 * Keeps a live WebSocket connection per logged-in user and invalidates
 * TanStack Query caches whenever orders, payments, or print jobs change.
 */
export function useLiveUpdates(
  token: string | null,
  onPrintFailed?: (message: string) => void,
  onSessionReplaced?: () => void,
): WsConnectionStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<WsConnectionStatus>('disconnected');

  useEffect(() => {
    if (!token) {
      setStatus('disconnected');
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;

      const url = buildWsUrl(token);
      socket = new WebSocket(url);

      socket.onopen = () => {
        if (!disposed) {
          setStatus('connected');
        }
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsEventMessage;
          if (
            parsed.type === 'order.updated' ||
            parsed.type === 'payment.recorded' ||
            parsed.type === 'order.closed' ||
            parsed.type === 'refund.recorded' ||
            parsed.type === 'order.cancelled'
          ) {
            void queryClient.invalidateQueries({ queryKey: ['catalog'] });
            void queryClient.invalidateQueries({ queryKey: ['orders'] });
            void queryClient.invalidateQueries({ queryKey: ['order'] });
            void queryClient.invalidateQueries({ queryKey: ['report'] });
          }

          if (parsed.type === 'print_job.updated' || parsed.type === 'print_job.failed') {
            void queryClient.invalidateQueries({ queryKey: ['print-jobs'] });
          }

          if (parsed.type === 'catalog.updated' || parsed.type === 'table_lock.updated') {
            void queryClient.invalidateQueries({ queryKey: ['catalog'] });
            void queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
          }

          if (parsed.type === 'print_job.failed' && onPrintFailed) {
            const printerName = String(parsed.payload?.printerName ?? 'Yazıcı');
            const errText = String(parsed.payload?.error ?? 'Bağlantı hatası');
            onPrintFailed(`${printerName} yazdırma hatası: ${errText}`);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      socket.onclose = (event) => {
        if (disposed) return;
        if (event.code === 4001) {
          disposed = true;
          setStatus('disconnected');
          onSessionReplaced?.();
          return;
        }
        setStatus('reconnecting');
        reconnectTimer = window.setTimeout(connect, 2000);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      socket?.close();
    };
  }, [token, queryClient, onPrintFailed, onSessionReplaced]);

  return status;
}
