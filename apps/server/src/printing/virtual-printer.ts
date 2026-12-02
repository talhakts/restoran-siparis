import net from 'node:net';
import { decodeCp857 } from './escpos.js';

export interface ReceivedVirtualTicket {
  printerName: string;
  raw: Buffer;
  text: string;
  receivedAt: number;
}

export interface VirtualPrinterOptions {
  name: string;
  host?: string;
  port: number;
  onTicket: (ticket: ReceivedVirtualTicket) => void;
}

export interface VirtualPrinterServer {
  start: () => Promise<number>;
  stop: () => Promise<void>;
}

/**
 * Local TCP thermal printer simulator for hardware-free development and testing.
 */
export function createVirtualPrinterServer(
  options: VirtualPrinterOptions,
): VirtualPrinterServer {
  const { name, host = '127.0.0.1', port, onTicket } = options;

  const server = net.createServer((socket) => {
    const chunks: Buffer[] = [];

    socket.on('data', (chunk) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });

    socket.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (raw.length === 0) {
        return;
      }
      onTicket({
        printerName: name,
        raw,
        text: decodeCp857(raw),
        receivedAt: Date.now(),
      });
    });
  });

  return {
    start: () =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      }),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      }),
  };
}
