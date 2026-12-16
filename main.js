const { app, BrowserWindow, dialog, ipcMain, protocol, Menu, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, 'app');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.png': 'image/png', '.svg': 'image/svg+xml' };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

let win, dirty = false, pendingFile = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => /\.pdf$/i.test(a)) || null;

function readPdf(p) { return { path: p, name: path.basename(p), bytes: fs.readFileSync(p) }; }
function sendOpen(p) { if (win && !win.isDestroyed()) { win.webContents.send('open-file', readPdf(p)); app.addRecentDocument(p); } else pendingFile = p; }

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 900, backgroundColor: '#2b2d31', title: 'Open PDF Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadURL('app://local/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('did-finish-load', () => { if (pendingFile) { const f = pendingFile; pendingFile = null; sendOpen(f); } });
  win.on('close', (e) => {
    if (!dirty) return;
    const r = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Discard changes', 'Cancel'], defaultId: 1, cancelId: 1, message: 'You have unsaved changes.' });
    if (r === 1) e.preventDefault();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => { const f = argv.find((a) => /\.pdf$/i.test(a)); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } if (f) sendOpen(f); });
app.on('open-file', (e, p) => { e.preventDefault(); sendOpen(p); });

app.whenReady().then(() => {
  protocol.handle('app', async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const file = path.normalize(path.join(ROOT, rel));
    if (!file.startsWith(ROOT + path.sep)) return new Response('Forbidden', { status: 403 });
    try { return new Response(await fs.promises.readFile(file), { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  });

  ipcMain.handle('open', async () => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'PDF', extensions: ['pdf'] }], properties: ['openFile'] });
    if (r.canceled) return null; app.addRecentDocument(r.filePaths[0]); return readPdf(r.filePaths[0]);
  });
  ipcMain.handle('save', async (_e, bytes, existing, suggested) => {
    let target = existing;
    if (!target) {
      const r = await dialog.showSaveDialog(win, { defaultPath: (suggested || 'document') + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled) return null; target = r.filePath;
    }
    await fs.promises.writeFile(target, Buffer.from(bytes)); return target;
  });
  ipcMain.on('dirty', (_e, v) => { dirty = !!v; });

  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => win.webContents.send('menu', 'open') }, mac ? { role: 'close' } : { role: 'quit' }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
