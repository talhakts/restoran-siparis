import path from 'node:path';
import {
  loadOrCreateSecret,
  startPosServer,
} from '../../server/src/embedded.js';

async function main() {
  const dataDir = process.env.POS_DATA_DIR;
  const webDistDir = process.env.POS_WEB_DIST_DIR || null;
  const migrationsFolder = process.env.POS_MIGRATIONS_DIR;
  const port = Number(process.env.POS_PORT || '3001');

  if (!dataDir) {
    console.error('POS_DATA_DIR ortam değişkeni eksik.');
    process.exit(1);
  }

  const databasePath = path.join(dataDir, 'pos.db');
  const backupDir = path.join(dataDir, 'backups');
  const appSecret = loadOrCreateSecret(dataDir);

  const server = await startPosServer({
    host: '0.0.0.0',
    port,
    databasePath,
    appSecret,
    backupDir,
    webDistDir,
    migrationsFolder,
    autoSeedIfEmpty: true,
    logger: process.env.POS_LOG === '1',
  });

  // Signal Electron parent process that the server is listening and ready
  process.stdout.write(
    `POS_READY:${JSON.stringify({
      port: server.port,
      localIp: server.localIp,
      localUrl: server.localUrl,
      lanUrl: server.lanUrl,
    })}\n`,
  );

  const shutdown = async () => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

void main().catch((err) => {
  console.error('Sunucu başlatma hatası:', err);
  process.exit(1);
});
