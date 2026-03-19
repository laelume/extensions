import * as vscode from 'vscode';
import * as path from 'path';
import { renderSpectrogram, getDefaultParams, SpectrogramParams } from './renderer';

const AUDIO_EXTENSIONS = new Set(['.wav', '.flac', '.mp3', '.ogg', '.opus', '.m4a', '.aiff']);

async function getSiblingFiles(fsPath: string): Promise<string[]> {
  const dir = path.dirname(fsPath);
  const dirUri = vscode.Uri.file(dir);
  const entries = await vscode.workspace.fs.readDirectory(dirUri);
  return entries
    .filter(([, type]) => type === vscode.FileType.File)
    .map(([name]) => path.join(dir, name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

async function getSiblingAudioFiles(fsPath: string): Promise<string[]> {
  const siblings = await getSiblingFiles(fsPath);
  return siblings.filter(f => AUDIO_EXTENSIONS.has(path.extname(f).toLowerCase()));
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export class SpectrogramEditorProvider implements vscode.CustomReadonlyEditorProvider {

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      'spectrogram.viewer',
      new SpectrogramEditorProvider(context),
      {
        supportsMultipleEditorsPerDocument: false,
        webviewOptions: { retainContextWhenHidden: true }
      }
    );
  }

  private readonly cache = new Map<string, string>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  async openCustomDocument(
    uri: vscode.Uri,
    _openContext: vscode.CustomDocumentOpenContext,
    _token: vscode.CancellationToken
  ): Promise<vscode.CustomDocument> {
    return { uri, dispose: () => {} };
  }

  async resolveCustomEditor(
    document: vscode.CustomDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const fsPath = document.uri.fsPath;
    const dir = vscode.Uri.file(path.dirname(fsPath));

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [dir, this.context.extensionUri]
    };

    let currentUri    = document.uri;
    let currentParams = getDefaultParams();

    webviewPanel.webview.onDidReceiveMessage(async (msg) => {
      if (msg.command === 'navigate') {
        const next = await this.navigateTo(msg.direction, currentUri, currentParams, webviewPanel);
        if (next) { currentUri = next; }
      }
      if (msg.command === 'rerender') {
        currentParams = msg.params as SpectrogramParams;
        // Bust cache so new params take effect
        const cacheKey = await this.getCacheKey(currentUri.fsPath);
        this.cache.delete(cacheKey);
        await this.renderFile(currentUri.fsPath, currentUri, currentParams, webviewPanel);
      }
    });

    await this.renderFile(fsPath, document.uri, currentParams, webviewPanel);
  }

  private async navigateTo(
    direction: 'prev' | 'next',
    currentUri: vscode.Uri,
    params: SpectrogramParams,
    webviewPanel: vscode.WebviewPanel
  ): Promise<vscode.Uri | null> {
    const siblings = await getSiblingFiles(currentUri.fsPath);
    const idx = siblings.indexOf(currentUri.fsPath);
    if (idx === -1) { return null; }

    const targetIdx = direction === 'prev' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= siblings.length) { return null; }

    const targetPath = siblings[targetIdx];
    const targetUri  = vscode.Uri.file(targetPath);
    const isAudio    = AUDIO_EXTENSIONS.has(path.extname(targetPath).toLowerCase());

    if (isAudio) {
      await this.renderFile(targetPath, targetUri, params, webviewPanel);
      return targetUri;
    } else {
      // Open non-audio file in default editor, leave this panel as-is
      await vscode.commands.executeCommand('vscode.open', targetUri);
      return null;
    }
  }

  private async renderFile(
    fsPath: string,
    uri: vscode.Uri,
    params: SpectrogramParams,
    webviewPanel: vscode.WebviewPanel
  ): Promise<void> {
    const dir = vscode.Uri.file(path.dirname(fsPath));
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [dir, this.context.extensionUri]
    };

    const audioSrc = webviewPanel.webview.asWebviewUri(uri).toString();
    webviewPanel.webview.html = this.getLoadingHtml(path.basename(fsPath));

    const siblings = await getSiblingFiles(fsPath);
    const idx      = siblings.indexOf(fsPath);
    const hasPrev  = idx > 0;
    const hasNext  = idx < siblings.length - 1;
    const position = idx >= 0 ? `${idx + 1} / ${siblings.length}` : '';

    try {
      // Cache key includes params so different param combos are cached separately
      const cacheKey = `${await this.getCacheKey(fsPath)}::${JSON.stringify(params)}`;
      let pngBase64  = this.cache.get(cacheKey);

      let viewportPx = 0;
      if (!pngBase64) {
        const result = await renderSpectrogram(fsPath, params);
        pngBase64    = result.png;
        viewportPx   = result.viewportPx;
        this.cache.set(cacheKey, JSON.stringify(result));
      } else {
        const cached = JSON.parse(this.cache.get(cacheKey) || '{}');
        viewportPx   = cached.viewportPx || 0;
      }

      webviewPanel.webview.html = this.getSpectrogramHtml(
        pngBase64, audioSrc, path.basename(fsPath),
        hasPrev, hasNext, position, params, viewportPx
      );


    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      webviewPanel.webview.html = this.getErrorHtml(path.basename(fsPath), message);
    }
  }

  private async getCacheKey(fsPath: string): Promise<string> {
    try {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.file(fsPath));
      return `${fsPath}::${stat.mtime}`;
    } catch {
      return fsPath;
    }
  }

  private getLoadingHtml(filename: string): string {
    return `<!DOCTYPE html>
<html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
  body {
    margin: 0; background: #1e1e1e; color: #ccc;
    font-family: var(--vscode-font-family, sans-serif);
    font-size: 13px; display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    height: 100vh; gap: 12px;
  }
  .spinner {
    width: 28px; height: 28px;
    border: 2px solid #444; border-top-color: #888;
    border-radius: 50%; animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
  <div class="spinner"></div>
  <span>Rendering spectrogram for <strong>${escapeHtml(filename)}</strong>…</span>
</body>
</html>`;
  }

  private getSpectrogramHtml(
    pngBase64: string,
    audioSrc: string,
    filename: string,
    hasPrev: boolean,
    hasNext: boolean,
    position: string,
    params: SpectrogramParams,
    viewportPx: number,
  ): string {
    const p = params;
    return `<!DOCTYPE html>

<html>
<head>
<meta http-equiv="Content-Security-Policy"
  content="default-src 'none'; img-src data:; media-src * blob:; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #1e1e1e; display: flex; flex-direction: column;
    height: 100vh; overflow: hidden;
    font-family: var(--vscode-font-family, sans-serif);
    font-size: 12px; color: #aaa;
  }

  /* ── title bar ── */
  #title-bar {
    padding: 5px 8px; background: #252526;
    border-bottom: 1px solid #333;
    display: flex; align-items: center; gap: 6px; min-width: 0;
    flex-shrink: 0;
  }
  #title-bar .filename {
    flex: 1; color: #ccc; font-size: 12px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
  }
  #title-bar .position { color: #666; font-size: 11px; white-space: nowrap; flex-shrink: 0; }
  .nav-btn {
    background: none; border: 1px solid #444; border-radius: 3px;
    color: #aaa; cursor: pointer; font-size: 13px; line-height: 1;
    padding: 2px 7px; flex-shrink: 0;
    transition: background 0.1s, color 0.1s; user-select: none;
  }
  .nav-btn:hover:not(:disabled) { background: #37373d; color: #fff; }
  .nav-btn:disabled { opacity: 0.25; cursor: default; }

  /* ── main content row ── */
  #content-row {
    flex: 1; min-height: 0; display: flex; flex-direction: row;
  }

  /* ── left toolbar ── */
  #toolbar {
    width: 110px; flex-shrink: 0;
    background: #252526; border-right: 1px solid #333;
    display: flex; flex-direction: column;
    gap: 10px; padding: 10px 8px; overflow-y: auto;
  }
  .param-group { display: flex; flex-direction: column; gap: 3px; }
  .param-label {
    font-size: 10px; color: #666; text-transform: uppercase;
    letter-spacing: 0.04em; user-select: none;
  }
  .param-select {
    background: #1e1e1e; border: 1px solid #3c3c3c;
    color: #ccc; font-size: 11px; border-radius: 3px;
    padding: 2px 4px; width: 100%; cursor: pointer;
    appearance: none; -webkit-appearance: none;
  }
  .param-select:hover { border-color: #555; }
  .param-select:focus { outline: 1px solid #0078d4; border-color: #0078d4; }
  #kaiser-group { display: none; }
  #toolbar-divider {
    border: none; border-top: 1px solid #333; margin: 2px 0;
  }
  #btn-rerender {
    background: #0e639c; border: none; border-radius: 3px;
    color: #fff; font-size: 11px; padding: 4px 6px;
    cursor: pointer; text-align: center; user-select: none;
    transition: background 0.1s;
  }
  #btn-rerender:hover { background: #1177bb; }
  #btn-rerender.rendering { background: #444; cursor: default; }

  /* ── spectrogram region ── */

  #spectrogram-column {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  }
  #spectrogram-wrapper {
    flex: 1; min-height: 0; min-height: 0;
    position: relative; overflow-x: auto; overflow-y: hidden; cursor: crosshair;
  }
  #spectrogram-img {
    width: auto; height: 100%;
    display: block; user-select: none;
  }
  #playhead-canvas {
    position: absolute; top: 0; left: 0;
    pointer-events: none;
  }
  #time-tooltip {
    position: absolute; top: 6px;
    background: rgba(0,0,0,0.7); color: #fff;
    padding: 2px 6px; border-radius: 3px; font-size: 11px;
    pointer-events: none; display: none; white-space: nowrap;
  }

  /* ── player bar ── */
  #player-bar {
    padding: 10px 14px; background: #252526;
    border-top: 1px solid #333; display: flex;
    align-items: center; gap: 10px; flex-shrink: 0;
    overflow: hidden;
  }
  
  audio { flex: 1; height: 28px; min-width: 0; max-width: 100%; }

</style>
</head>
<body>

<div id="title-bar">
  <button class="nav-btn" id="btn-prev" title="Previous audio file (←)" ${hasPrev ? '' : 'disabled'}>&#8592;</button>
  <span class="filename">${escapeHtml(filename)}</span>
  <span class="position">${escapeHtml(position)}</span>
  <button class="nav-btn" id="btn-next" title="Next audio file (→)" ${hasNext ? '' : 'disabled'}>&#8594;</button>
</div>

<div id="content-row">

  <div id="toolbar">

    <div class="param-group">
      <span class="param-label">Colormap</span>
      <select class="param-select" id="sel-colormap">
        ${['magma','viridis','inferno','plasma','gray'].map(v =>
          `<option value="${v}" ${p.colorMap === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="param-group">
      <span class="param-label">Window</span>
      <select class="param-select" id="sel-window">
        ${['hann','hamming','blackman','bartlett','kaiser','boxcar'].map(v =>
          `<option value="${v}" ${p.window === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="param-group" id="kaiser-group">
      <span class="param-label">Kaiser β</span>
      <select class="param-select" id="sel-kaiser">
        ${[5,8,10,14,18,20].map(v =>
          `<option value="${v}" ${p.kaiserBeta === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="param-group">
      <span class="param-label">Mel bands</span>
      <select class="param-select" id="sel-mels">
        ${[64,128,256].map(v =>
          `<option value="${v}" ${p.nMels === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="param-group">
      <span class="param-label">FFT size</span>
      <select class="param-select" id="sel-fft">
        ${[512,1024,2048,4096].map(v =>
          `<option value="${v}" ${p.fftSize === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="param-group">
      <span class="param-label">Hop length</span>
      <select class="param-select" id="sel-hop">
        ${[128,256,512,1024].map(v =>
          `<option value="${v}" ${p.hopLength === v ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <hr id="toolbar-divider">

    <button id="btn-rerender">Re-render</button>
  </div>

  <div id="spectrogram-column">
    <div id="spectrogram-wrapper">
      <img id="spectrogram-img" src="data:image/png;base64,${pngBase64}" alt="spectrogram" draggable="false" />
      <canvas id="playhead-canvas"></canvas>
      <div id="time-tooltip"></div>
    </div>

    <div id="player-bar">
      <audio id="audio" controls preload="metadata" src="${audioSrc}"></audio>
    </div>
  
  </div>

</div>

<script>

  const VIEWPORT_PX = ${viewportPx};
  const vscode      = acquireVsCodeApi();
  const audio       = document.getElementById('audio');
  const img         = document.getElementById('spectrogram-img');
  const canvas      = document.getElementById('playhead-canvas');
  const ctx         = canvas.getContext('2d');
  const wrapper     = document.getElementById('spectrogram-wrapper');
  const tooltip     = document.getElementById('time-tooltip');
  const btnRerender = document.getElementById('btn-rerender');
  const kaiserGroup = document.getElementById('kaiser-group');
  const selWindow   = document.getElementById('sel-window');

  // Show/hide kaiser beta when window = kaiser
  function updateKaiserVisibility() {
    kaiserGroup.style.display = selWindow.value === 'kaiser' ? 'flex' : 'none';
  }
  selWindow.addEventListener('change', updateKaiserVisibility);
  updateKaiserVisibility();

  // Navigation
  document.getElementById('btn-prev').addEventListener('click', () => {
    vscode.postMessage({ command: 'navigate', direction: 'prev' });
  });
  document.getElementById('btn-next').addEventListener('click', () => {
    vscode.postMessage({ command: 'navigate', direction: 'next' });
  });
  document.addEventListener('keydown', (e) => {
    if (e.target === audio) { return; }
    if (e.key === 'ArrowLeft')  { vscode.postMessage({ command: 'navigate', direction: 'prev' }); }
    if (e.key === 'ArrowRight') { vscode.postMessage({ command: 'navigate', direction: 'next' }); }
  });

  // Re-render with current toolbar params
  btnRerender.addEventListener('click', () => {
    if (btnRerender.classList.contains('rendering')) { return; }
    btnRerender.textContent = 'Rendering…';
    btnRerender.classList.add('rendering');
    const params = {
      colorMap:    document.getElementById('sel-colormap').value,
      window:      document.getElementById('sel-window').value,
      kaiserBeta:  Number(document.getElementById('sel-kaiser').value),
      nMels:       Number(document.getElementById('sel-mels').value),
      fftSize:     Number(document.getElementById('sel-fft').value),
      hopLength:   Number(document.getElementById('sel-hop').value),
      maxDuration: ${p.maxDuration},
      dpi:         ${p.dpi},
    };
    vscode.postMessage({ command: 'rerender', params });
  });

  // Playhead
  function formatTime(s) {
    const m   = Math.floor(s / 60);
    const sec = Math.floor(s % 60).toString().padStart(2, '0');
    const ms  = Math.floor((s % 1) * 10);
    return m + ':' + sec + '.' + ms;
  }

  function drawPlayhead() {
    canvas.width  = img.naturalWidth;
    canvas.style.width = img.naturalWidth + 'px';
    canvas.height = wrapper.offsetHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (audio.duration && canvas.width > 0) {
      const x = (audio.currentTime / audio.duration) * img.naturalWidth;
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
    }
    requestAnimationFrame(drawPlayhead);
  }

  wrapper.addEventListener('click', (e) => {
    console.log('naturalWidth:', img.naturalWidth, 'scrollLeft:', wrapper.scrollLeft);

    if (!audio.duration) { return; }
    const rect  = wrapper.getBoundingClientRect();
    const ratio = (wrapper.scrollLeft + e.clientX - rect.left) / img.naturalWidth;
    audio.currentTime = Math.max(0, Math.min(ratio * audio.duration, audio.duration));
  });

  wrapper.addEventListener('mousemove', (e) => {
    if (!audio.duration) { return; }
    const rect  = wrapper.getBoundingClientRect();
    const ratio = (wrapper.scrollLeft + e.clientX - rect.left) / img.naturalWidth;
    const t     = Math.max(0, Math.min(ratio * audio.duration, audio.duration));
    tooltip.textContent   = formatTime(t);
    tooltip.style.display = 'block';
    const tw = tooltip.offsetWidth;
    let left = e.clientX - rect.left - tw / 2;
    left = Math.max(4, Math.min(left, rect.width - tw - 4));
    tooltip.style.left = left + 'px';
  });

  wrapper.addEventListener('mouseleave', () => { tooltip.style.display = 'none'; });


  // Enabling mousewheel zoom scroll
  wrapper.addEventListener('wheel', (e) => {
    e.preventDefault();

    if (e.ctrlKey) {
      // Zoom in/out on time axis by scaling image width
      const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
      const currentWidth = img.offsetWidth || img.naturalWidth;
      const newWidth = Math.max(wrapper.offsetWidth, currentWidth * zoomFactor);
      img.style.width = newWidth + 'px';
      canvas.style.width = newWidth + 'px';
      canvas.width = newWidth;
    } else {
      // Plain wheel or shift+wheel — scroll horizontally
      wrapper.scrollLeft += e.deltaY;
    }
  }, { passive: false });









  new ResizeObserver(() => {
    // width stays at img.naturalWidth — don't redraw
    canvas.height = wrapper.offsetHeight;
  }).observe(wrapper);

  
  img.addEventListener('load', () => {
    wrapper.style.width    = VIEWPORT_PX + 'px';
    wrapper.style.maxWidth = VIEWPORT_PX + 'px';
    drawPlayhead();
  });
  if (img.complete) {
    wrapper.style.width    = VIEWPORT_PX + 'px';
    wrapper.style.maxWidth = VIEWPORT_PX + 'px';
    drawPlayhead();
  }


</script>
</body>
</html>`;
  }

  private getErrorHtml(filename: string, message: string): string {
    return `<!DOCTYPE html>
<html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
  body {
    margin: 0; background: #1e1e1e; color: #ccc;
    font-family: var(--vscode-font-family, sans-serif);
    font-size: 13px; display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    height: 100vh; gap: 10px; padding: 32px; text-align: center;
  }
  .error-title { color: #f48771; font-size: 14px; font-weight: 600; }
  pre { background: #2d2d2d; padding: 12px; border-radius: 4px;
        font-size: 11px; color: #aaa; max-width: 600px;
        white-space: pre-wrap; word-break: break-all; }
  .hint { color: #888; font-size: 12px; }
</style>
</head>
<body>
  <div class="error-title">Failed to render spectrogram for ${escapeHtml(filename)}</div>
  <pre>${escapeHtml(message)}</pre>
  <div class="hint">Make sure Python 3 and scipy are installed:<br>
    <code>pip install scipy matplotlib numpy</code>
  </div>
</body>
</html>`;
  }
}