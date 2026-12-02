import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const distDir = path.join(root, 'dist');
const serverOutDir = path.join(distDir, 'server');
const runtimeOutDir = path.join(distDir, 'runtime');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(serverOutDir, { recursive: true });
fs.mkdirSync(runtimeOutDir, { recursive: true });

const importMetaBanner = {
  js: "const __importMetaUrl = require('node:url').pathToFileURL(__filename).href;",
};
const importMetaDefine = {
  'import.meta.url': '__importMetaUrl',
};

// 1. Electron main process bundle (zero native dependencies)
await build({
  entryPoints: [path.join(root, 'src/main.ts')],
  outfile: path.join(distDir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  banner: importMetaBanner,
  define: importMetaDefine,
  external: ['electron', 'electron-updater'],
});

// 2. Sidecar POS server bundle (runs on bundled node.exe with better-sqlite3)
await build({
  entryPoints: [path.join(root, 'src/server-entry.ts')],
  outfile: path.join(serverOutDir, 'server.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: false,
  banner: importMetaBanner,
  define: importMetaDefine,
  external: ['better-sqlite3'],
});

// 3. Copy Node.js runtime binary for sidecar execution
fs.copyFileSync(process.execPath, path.join(runtimeOutDir, 'node.exe'));

// 4. Copy prebuilt better-sqlite3 package (package.json, lib, prebuilds/win32-x64)
const sqliteSrc = fs.realpathSync(
  path.resolve(root, '../server/node_modules/better-sqlite3'),
);
const sqliteDest = path.join(serverOutDir, 'node_modules', 'better-sqlite3');
fs.mkdirSync(sqliteDest, { recursive: true });
fs.copyFileSync(
  path.join(sqliteSrc, 'package.json'),
  path.join(sqliteDest, 'package.json'),
);
fs.cpSync(path.join(sqliteSrc, 'lib'), path.join(sqliteDest, 'lib'), {
  recursive: true,
});

const winPrebuildFile = path.join(sqliteSrc, 'prebuilds', 'win32-x64.node');
if (fs.existsSync(winPrebuildFile)) {
  const prebuildsDest = path.join(sqliteDest, 'prebuilds');
  fs.mkdirSync(prebuildsDest, { recursive: true });
  fs.copyFileSync(
    winPrebuildFile,
    path.join(prebuildsDest, 'win32-x64.node'),
  );
} else if (fs.existsSync(path.join(sqliteSrc, 'build', 'Release'))) {
  fs.cpSync(
    path.join(sqliteSrc, 'build', 'Release'),
    path.join(sqliteDest, 'build', 'Release'),
    { recursive: true },
  );
} else {
  throw new Error(
    `better-sqlite3 Windows prebuild bulunamadı: ${winPrebuildFile}`,
  );
}

console.log('Desktop main + sidecar server + runtime hazırlandı: apps/desktop/dist');
