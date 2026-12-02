import net from 'node:net';

export interface TcpPrintRequest {
  host: string;
  port: number;
  payload: Buffer;
  timeoutMs?: number;
}

export type PrintTransport = (request: TcpPrintRequest) => Promise<void>;

/**
 * Sends raw ESC/POS bytes over TCP to a network thermal printer with timeout safety.
 */
export const sendToTcpPrinter: PrintTransport = ({
  host,
  port,
  payload,
  timeoutMs = 3000,
}) =>
  new Promise<void>((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    socket.setTimeout(timeoutMs);

    socket.once('timeout', () => {
      finish(new Error(`Yazıcı bağlantı zaman aşımı (${host}:${port})`));
    });

    socket.once('error', (err) => {
      finish(err);
    });

    socket.connect(port, host, () => {
      socket.write(payload, (writeErr) => {
        if (writeErr) {
          finish(writeErr);
          return;
        }
        socket.end(() => {
          finish();
        });
      });
    });
  });
