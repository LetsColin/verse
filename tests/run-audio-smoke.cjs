// Integrationstest im echten Electron-Renderer, mit eigener Bibliothek und stummer WAV-Datei.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'verse-audio-smoke-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(require('electron'), [path.join(__dirname, 'audio-smoke.cjs'), root, data], {
  env, encoding: 'utf8', windowsHide: true, timeout: 35000,
});
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.error) console.error(result.error.message);
// Nur den unmittelbar zuvor angelegten, absolut geprüften Testordner entfernen.
if (path.dirname(data) === path.resolve(os.tmpdir()) && path.basename(data).startsWith('verse-audio-smoke-')) {
  fs.rmSync(data, { recursive: true, force: true });
}
process.exit(result.status === 0 ? 0 : 1);
