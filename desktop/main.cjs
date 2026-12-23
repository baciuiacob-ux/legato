// LEGATO pentru macOS: încarcă aplicația din fișierele locale (dosarul app/), fără rețea și fără browser.
const { app, BrowserWindow, protocol, net, session, systemPreferences, shell, Menu } = require('electron');
const path = require('node:path'); const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, 'app');
// schemă proprie, tratată ca sigură: necesară pentru microfon, AudioWorklet, fetch și IndexedDB
protocol.registerSchemesAsPrivileged([{ scheme: 'legato', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);

function createWindow() {
  const win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 900, minHeight: 560, backgroundColor: '#07090d', title: 'LEGATO',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('legato://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.loadURL('legato://app/index.html');
}

app.whenReady().then(async () => {
  protocol.handle('legato', req => {
    const u = new URL(req.url); let rel = decodeURIComponent(u.pathname); if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT)) return new Response('interzis', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  // doar microfonul (și MIDI) sunt permise; restul cererilor de permisiuni sunt refuzate
  const allowed = new Set(['media', 'midi', 'midiSysex', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => allowed.has(perm));
  if (process.platform === 'darwin') { try { await systemPreferences.askForMediaAccess('microphone'); } catch {} }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'LEGATO', submenu: [{ role: 'about', label: 'Despre LEGATO' }, { type: 'separator' }, { role: 'hide', label: 'Ascunde LEGATO' }, { role: 'quit', label: 'Închide LEGATO' }] },
    { label: 'Editare', submenu: [{ role: 'copy', label: 'Copiază' }, { role: 'paste', label: 'Lipește' }, { role: 'selectAll', label: 'Selectează tot' }] },
    { label: 'Afișare', submenu: [{ role: 'togglefullscreen', label: 'Ecran complet' }, { role: 'reload', label: 'Reîncarcă' }, { role: 'resetZoom', label: 'Mărime normală' }, { role: 'zoomIn', label: 'Mărește' }, { role: 'zoomOut', label: 'Micșorează' }] },
    { label: 'Fereastră', submenu: [{ role: 'minimize', label: 'Minimizează' }, { role: 'close', label: 'Închide fereastra' }] },
  ]));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
