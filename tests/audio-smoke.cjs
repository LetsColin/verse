const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const electron = require('electron');
const root = process.argv[2], data = process.argv[3];
process.env.AMLL_USER_DATA = data;
const windows = [], NativeWindow = electron.BrowserWindow;
class TestWindow extends NativeWindow {
  constructor(options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, offscreen: true } });
    windows.push(this);
  }
  show() {}
  showInactive() {}
}
const Module = require('node:module'), originalLoad = Module._load;
const testElectron = {
  ...electron, BrowserWindow: TestWindow,
  net: { ...electron.net, fetch: async () => { throw Error('External network disabled in audio smoke test'); } },
  globalShortcut: { register: () => true, unregister: () => {}, unregisterAll: () => {} },
};
Module._load = function(request, ...args) {
  return request === 'electron' ? testElectron : originalLoad.call(this, request, ...args);
};
const timer = setTimeout(() => { console.error('Audio smoke timeout'); electron.app.exit(1); }, 25000);
require(path.join(root, 'electron/main.cjs'));
(async () => {
  await electron.app.whenReady();
  const main = windows[0];
  await once(main.webContents, 'did-finish-load');
  await new Promise(resolve => setTimeout(resolve, 800));
  const wav = path.join(data, '100%20live.wav'), rate = 8000, samples = rate * 3;
  const b = Buffer.alloc(44 + samples * 2);
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36);
  b.writeUInt32LE(samples * 2, 40); fs.writeFileSync(wav, b);
  const result = await main.webContents.executeJavaScript(`(async()=>{
    const engine = window.__AMLL_DEBUG__.audioEngine;
    await engine.load(${JSON.stringify(wav)}, false);
    await engine.play(false);
    await new Promise(resolve => setTimeout(resolve, 250));
    const status = { ready: engine.audio.readyState, paused: engine.paused, position: engine.position };
    engine.stop(); return status;
  })()`);
  assert.ok(result.ready >= 2, 'WAV must be decoded');
  assert.equal(result.paused, false, 'Playback must start');
  assert.ok(result.position > 0, 'Playback position must advance through the real audio graph');
  console.log('AUDIO SMOKE PASS', JSON.stringify(result));
  clearTimeout(timer); electron.app.exit(0);
})().catch(error => { console.error(error); clearTimeout(timer); electron.app.exit(1); });
