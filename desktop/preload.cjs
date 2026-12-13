// The bridge between the Studio page and the desktop program (main.cjs):
// window.msxdesk. The page has no other access to the computer.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// main.cjs answers { ok } or { error }: an error becomes an Error with a
// message for people
async function call(name, ...args) {
  const r = await ipcRenderer.invoke(name, ...args);
  if (r && 'error' in r) throw new Error(r.error);
  return r ? r.ok : undefined;
}
// a file from main.cjs: its bytes as an ArrayBuffer
const toFile = (f) => (f ? { ...f, data: f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) } : null);
const on = (channel, fn) => ipcRenderer.on(channel, (_e, ...a) => fn(...a));

contextBridge.exposeInMainWorld('msxdesk', {
  platform: process.platform,
  openFile: async () => toFile(await call('open-file')),
  readFile: async (path) => toFile(await call('read-file', path)),
  // a Save dialog for a file of this kind (mtk, mid, vgm, rom, wav, mp3);
  // resolves to the path written, or null when cancelled
  saveFile: (o) => call('save-file', { name: o?.name, data: o?.data, kind: o?.kind }),
  writeFile: (path, data) => call('write-file', path, data),
  setCurrent: (path) => call('set-current', path),
  lastFile: async (path, unsaved) => toFile(await call('last-file', path, !!unsaved)),
  // a file dropped on the window: only a real dropped file has a path
  openDropped: async (file) => {
    let p = '';
    try { p = webUtils.getPathForFile(file); } catch { /* not a file from the disk */ }
    if (!p) throw new Error('Only files from the disk can be opened');
    return toFile(await call('dropped', p));
  },
  askSave: (name) => call('ask-save', name),
  confirm: (message, ok) => call('confirm', message, ok),
  edit: (cmd) => call('edit', cmd),
  ready: () => call('ready'),
  flush: () => { call('flush').catch(() => {}); },
  close: () => call('close'),
  closeCancelled: () => call('close-cancelled'),
  onMenu: (fn) => on('menu', fn),
  onOpenPath: (fn) => on('open-path', fn),
  onNotice: (fn) => on('notice', fn),
  // a native menu or dialog took the keyboard: let go of held notes
  onReleaseKeys: (fn) => on('release-keys', fn),
  // the program is being ended by the system: keep the song in the autosave now
  onAutosave: (fn) => on('autosave-now', fn),
  // the window's zoom: 0 back to 100 %, +1 / -1 a step
  zoom: (d) => { call('zoom', d).catch(() => {}); },
  // the page answers at once (so the program knows it is alive), then asks
  onCloseRequest: (fn) => on('close-request', () => { call('close-ack'); fn(); }),
});
