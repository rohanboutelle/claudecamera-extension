'use strict';

const BUTTON_ID = 'claude-camera-btn';
const MODAL_ID  = 'claude-camera-modal';

const PROMPT_PRESETS = [
  'What does this say?',
  'Explain this',
  "What's wrong here?",
  'Transcribe the text',
];

// ── Settings helpers ─────────────────────────────────────────
const SETTINGS_KEY = 'ccam_settings';
const defaultSettings = {
  facingMode: 'environment',
  drawColor: '#1a6eff',
  lastPrompt: '',
};
function loadSettings() {
  return new Promise(r => {
    try {
      chrome.storage.local.get(SETTINGS_KEY, res => {
        r({ ...defaultSettings, ...(res?.[SETTINGS_KEY] || {}) });
      });
    } catch { r(defaultSettings); }
  });
}
function saveSettings(patch) {
  try {
    chrome.storage.local.get(SETTINGS_KEY, res => {
      const merged = { ...(res?.[SETTINGS_KEY] || {}), ...patch };
      chrome.storage.local.set({ [SETTINGS_KEY]: merged });
    });
  } catch {}
}
function loadScreenshots() {
  return new Promise(r => {
    try {
      chrome.storage.local.get('screenshots', res => r(res?.screenshots || []));
    } catch { r([]); }
  });
}
function deleteScreenshot(id) {
  return new Promise(r => {
    chrome.storage.local.get('screenshots', res => {
      const next = (res?.screenshots || []).filter(s => s.id !== id);
      chrome.storage.local.set({ screenshots: next }, () => r(next));
    });
  });
}

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',');
  const mime = meta.match(/:(.*?);/)[1];
  const bin  = atob(b64);
  const arr  = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

// ── Toolbar button injection ─────────────────────────────────
function findToolbar() {
  const fileInput = document.querySelector('input[type="file"]');
  if (fileInput) {
    let el = fileInput.parentElement;
    for (let i = 0; i < 5; i++) {
      if (!el) break;
      if ([...el.querySelectorAll('button')].length >= 1) return el;
      el = el.parentElement;
    }
  }
  for (const btn of document.querySelectorAll('button')) {
    const parent = btn.parentElement;
    if (!parent) continue;
    const kids = [...parent.children].filter(c => c.tagName === 'BUTTON' || c.tagName === 'LABEL');
    if (kids.length >= 2) {
      const rect = parent.getBoundingClientRect();
      if (rect.top > window.innerHeight * 0.5) return parent;
    }
  }
  for (const sel of ['[data-testid="input-menu-tools"]', 'fieldset > div:last-child', 'form .flex.items-center']) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function injectCameraButton() {
  if (document.getElementById(BUTTON_ID)) return;
  const toolbar = findToolbar();
  if (!toolbar) return;
  const btn = document.createElement('button');
  btn.id = BUTTON_ID;
  btn.type = 'button';
  btn.title = 'Take a photo / open screenshots';
  btn.setAttribute('aria-label', 'Take a photo with camera');
  btn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
    <circle cx="12" cy="13" r="4"/>
  </svg>`;
  btn.addEventListener('click', openCameraModal);
  toolbar.appendChild(btn);
}

// ── Modal ────────────────────────────────────────────────────
async function openCameraModal() {
  if (document.getElementById(MODAL_ID)) return;

  const settings    = await loadSettings();
  const screenshots = await loadScreenshots();

  const modal = document.createElement('div');
  modal.id = MODAL_ID;
  modal.innerHTML = `
    <div class="ccam-backdrop"></div>
    <div class="ccam-dialog" role="dialog" aria-modal="true">
      <div class="ccam-header">
        <span class="ccam-title">Camera</span>
        <div class="ccam-header-right">
          <button class="ccam-gallery-btn" title="Saved screenshots">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
              <circle cx="8.5" cy="8.5" r="1.5"/>
              <polyline points="21 15 16 10 5 21"/>
            </svg>
            <span class="ccam-gallery-count" ${screenshots.length ? '' : 'style="display:none"'}>${screenshots.length}</span>
          </button>
          <button class="ccam-flip-btn" title="Flip camera">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 4v6h6"/><path d="M23 20v-6h-6"/>
              <path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4-4.64 4.36A9 9 0 0 1 3.51 15"/>
            </svg>
          </button>
          <button class="ccam-close" aria-label="Close">&times;</button>
        </div>
      </div>

      <div class="ccam-body">
        <div class="ccam-live-wrap">
          <video class="ccam-video" autoplay playsinline muted></video>
        </div>
        <div class="ccam-annotate-wrap" style="display:none">
          <canvas class="ccam-photo-canvas"></canvas>
          <canvas class="ccam-draw-canvas"></canvas>
        </div>
        <div class="ccam-gallery-wrap" style="display:none">
          <div class="ccam-gallery-hint">
            Click the extension icon on any tab to save a screenshot here.
          </div>
          <div class="ccam-gallery-grid"></div>
        </div>
      </div>

      <div class="ccam-live-bar">
        <div class="ccam-zoom-row">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
          <input type="range" class="ccam-zoom-slider" min="1" max="3" step="0.05" value="1">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
        </div>
        <button class="ccam-snap-btn ccam-btn-primary">Capture</button>
      </div>

      <div class="ccam-annotate-bar" style="display:none">
        <div class="ccam-color-picker">
          <button class="ccam-color" data-color="#1a6eff" style="background:#1a6eff" title="Blue"></button>
          <button class="ccam-color" data-color="#ef2222" style="background:#ef2222" title="Red"></button>
          <button class="ccam-color" data-color="#18b818" style="background:#18b818" title="Green"></button>
          <button class="ccam-color" data-color="#111111" style="background:#111111" title="Black"></button>
          <button class="ccam-eraser-btn" title="Eraser">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 20H7L3 16C2.5 15.5 2.5 14.5 3 14L13 4C13.5 3.5 14.5 3.5 15 4L21 10C21.5 10.5 21.5 11.5 21 12L11 22"/>
              <line x1="18" y1="13" x2="9" y2="4"/>
            </svg>
          </button>
          <div class="ccam-undo-group">
            <button class="ccam-undo-btn" title="Undo (⌘Z)" disabled>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
            </button>
            <button class="ccam-redo-btn" title="Redo (⌘⇧Z)" disabled>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            </button>
          </div>
        </div>
        <div class="ccam-annotate-actions">
          <button class="ccam-retake-btn ccam-btn-secondary">Retake</button>
          <button class="ccam-done-btn ccam-btn-primary">Done</button>
        </div>
      </div>

      <div class="ccam-strip-wrap" style="display:none">
        <div class="ccam-strip"></div>
      </div>

      <div class="ccam-footer" style="display:none">
        <div class="ccam-prompt-chips"></div>
        <input type="text" class="ccam-prompt-input" placeholder="Optional message to Claude…">
        <button class="ccam-attach-btn ccam-btn-primary">
          Attach image (<span class="ccam-count">0</span>)
        </button>
      </div>

      <p class="ccam-error" style="display:none"></p>
    </div>`;

  document.body.appendChild(modal);

  // ── Elements ──
  const video        = modal.querySelector('.ccam-video');
  const liveWrap     = modal.querySelector('.ccam-live-wrap');
  const annotateWrap = modal.querySelector('.ccam-annotate-wrap');
  const galleryWrap  = modal.querySelector('.ccam-gallery-wrap');
  const galleryGrid  = modal.querySelector('.ccam-gallery-grid');
  const galleryCount = modal.querySelector('.ccam-gallery-count');
  const photoCanvas  = modal.querySelector('.ccam-photo-canvas');
  const drawCanvas   = modal.querySelector('.ccam-draw-canvas');
  const liveBar      = modal.querySelector('.ccam-live-bar');
  const annotateBar  = modal.querySelector('.ccam-annotate-bar');
  const zoomSlider   = modal.querySelector('.ccam-zoom-slider');
  const flipBtn      = modal.querySelector('.ccam-flip-btn');
  const galleryBtn   = modal.querySelector('.ccam-gallery-btn');
  const snapBtn      = modal.querySelector('.ccam-snap-btn');
  const retakeBtn    = modal.querySelector('.ccam-retake-btn');
  const doneBtn      = modal.querySelector('.ccam-done-btn');
  const undoBtn      = modal.querySelector('.ccam-undo-btn');
  const redoBtn      = modal.querySelector('.ccam-redo-btn');
  const eraserBtn    = modal.querySelector('.ccam-eraser-btn');
  const attachBtn    = modal.querySelector('.ccam-attach-btn');
  const countEl      = modal.querySelector('.ccam-count');
  const strip        = modal.querySelector('.ccam-strip');
  const stripWrap    = modal.querySelector('.ccam-strip-wrap');
  const footer       = modal.querySelector('.ccam-footer');
  const closeBtn     = modal.querySelector('.ccam-close');
  const backdrop     = modal.querySelector('.ccam-backdrop');
  const errorEl      = modal.querySelector('.ccam-error');
  const colorDots    = modal.querySelectorAll('.ccam-color');
  const titleEl      = modal.querySelector('.ccam-title');
  const promptInput  = modal.querySelector('.ccam-prompt-input');
  const promptChips  = modal.querySelector('.ccam-prompt-chips');

  // ── State ──
  let stream      = null;
  let facingMode  = settings.facingMode;
  let zoomLevel   = 1;
  let photos      = [];
  let drawColor   = settings.drawColor;
  let isErasing   = false;
  let isDrawing   = false;
  let lastX = 0, lastY = 0;
  let history     = [];
  let historyStep = -1;
  let mode        = 'live'; // 'live' | 'annotate' | 'gallery'

  promptInput.value = settings.lastPrompt || '';

  // Activate persisted color
  const activeDot = [...colorDots].find(d => d.dataset.color === drawColor) || colorDots[0];
  activeDot.classList.add('active');
  drawColor = activeDot.dataset.color;

  // ── Prompt chips ──
  PROMPT_PRESETS.forEach(text => {
    const chip = document.createElement('button');
    chip.className = 'ccam-chip';
    chip.textContent = text;
    chip.addEventListener('click', () => {
      promptInput.value = text;
      promptInput.focus();
    });
    promptChips.appendChild(chip);
  });

  // ── Error helpers ──
  function showError(msg) { errorEl.textContent = msg; errorEl.style.display = 'block'; }
  function hideError()    { errorEl.style.display = 'none'; }

  // ── Thumbnail strip ──
  function updateStrip() {
    stripWrap.style.display = photos.length ? '' : 'none';
    footer.style.display    = photos.length ? '' : 'none';
    countEl.textContent     = photos.length;
    strip.innerHTML = '';
    photos.forEach((p, i) => {
      const wrap = document.createElement('div');
      wrap.className = 'ccam-thumb-wrap';
      wrap.innerHTML = `<img src="${p.url}" class="ccam-thumb" alt="Photo ${i+1}">
        <button class="ccam-thumb-del" title="Remove">&times;</button>`;
      wrap.querySelector('.ccam-thumb-del').addEventListener('click', () => {
        URL.revokeObjectURL(photos[i].url);
        photos.splice(i, 1);
        updateStrip();
      });
      strip.appendChild(wrap);
    });
  }

  // ── Camera ──
  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      video.srcObject = stream;
      video.style.transform = facingMode === 'user' ? 'scaleX(-1)' : '';
      zoomSlider.value = '1';
      zoomLevel = 1;
    } catch (err) {
      showError(`Camera error: ${err.message}`);
      snapBtn.disabled = true;
    }
  }
  function stopCamera() {
    stream?.getTracks().forEach(t => t.stop());
    stream = null;
  }

  // ── Zoom ──
  zoomSlider.addEventListener('input', () => {
    zoomLevel = parseFloat(zoomSlider.value);
    video.style.transform = (facingMode === 'user' ? 'scaleX(-1) ' : '') + `scale(${zoomLevel})`;
    const track = stream?.getVideoTracks()[0];
    const caps  = track?.getCapabilities?.();
    if (caps?.zoom) {
      const hwZ = caps.zoom.min + ((zoomLevel - 1) / 2) * (caps.zoom.max - caps.zoom.min);
      track.applyConstraints({ advanced: [{ zoom: hwZ }] }).catch(() => {});
    }
  });

  // ── Flip ──
  flipBtn.addEventListener('click', async () => {
    stopCamera();
    facingMode = facingMode === 'environment' ? 'user' : 'environment';
    saveSettings({ facingMode });
    await startCamera();
  });

  // ── Mode switching ──
  function toLiveMode() {
    mode = 'live';
    liveWrap.style.display     = '';
    annotateWrap.style.display = 'none';
    galleryWrap.style.display  = 'none';
    liveBar.style.display      = '';
    annotateBar.style.display  = 'none';
    titleEl.textContent = 'Camera';
    hideError();
    startCamera();
  }
  function toAnnotateMode() {
    mode = 'annotate';
    liveWrap.style.display     = 'none';
    annotateWrap.style.display = '';
    galleryWrap.style.display  = 'none';
    liveBar.style.display      = 'none';
    annotateBar.style.display  = '';
    titleEl.textContent = 'Annotate';
    stopCamera();
    resetHistory();
  }
  function toGalleryMode() {
    mode = 'gallery';
    liveWrap.style.display     = 'none';
    annotateWrap.style.display = 'none';
    galleryWrap.style.display  = '';
    liveBar.style.display      = 'none';
    annotateBar.style.display  = 'none';
    titleEl.textContent = 'Saved screenshots';
    stopCamera();
    renderGallery();
  }
  galleryBtn.addEventListener('click', () => {
    if (mode === 'gallery') toLiveMode();
    else toGalleryMode();
  });

  // ── Gallery rendering ──
  async function renderGallery() {
    const shots = await loadScreenshots();
    galleryCount.textContent = shots.length;
    galleryCount.style.display = shots.length ? '' : 'none';
    galleryGrid.innerHTML = '';
    if (!shots.length) {
      galleryGrid.innerHTML = '<div class="ccam-empty">No screenshots yet.<br>Click the extension icon on any tab to save one.</div>';
      return;
    }
    shots.forEach(shot => {
      const card = document.createElement('div');
      card.className = 'ccam-gal-card';
      card.innerHTML = `
        <img src="${shot.dataUrl}" alt="${shot.title || 'Screenshot'}">
        <div class="ccam-gal-meta">${shot.title ? escapeHtml(shot.title).slice(0, 40) : 'Screenshot'}</div>
        <button class="ccam-gal-del" title="Delete">&times;</button>`;
      card.querySelector('img').addEventListener('click', () => useScreenshot(shot));
      card.querySelector('.ccam-gal-del').addEventListener('click', async (e) => {
        e.stopPropagation();
        const remaining = await deleteScreenshot(shot.id);
        galleryCount.textContent = remaining.length;
        galleryCount.style.display = remaining.length ? '' : 'none';
        renderGallery();
      });
      galleryGrid.appendChild(card);
    });
  }

  function useScreenshot(shot) {
    // Load the screenshot into the photo canvas and enter annotate mode
    const img = new Image();
    img.onload = () => {
      photoCanvas.width  = img.naturalWidth;
      photoCanvas.height = img.naturalHeight;
      drawCanvas.width   = img.naturalWidth;
      drawCanvas.height  = img.naturalHeight;
      photoCanvas.getContext('2d').drawImage(img, 0, 0);
      drawCanvas.getContext('2d').clearRect(0, 0, drawCanvas.width, drawCanvas.height);
      toAnnotateMode();
    };
    img.src = shot.dataUrl;
  }

  // ── Capture from live ──
  snapBtn.addEventListener('click', () => {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    const cw = Math.round(vw / zoomLevel);
    const ch = Math.round(vh / zoomLevel);
    const cx = Math.round((vw - cw) / 2);
    const cy = Math.round((vh - ch) / 2);
    photoCanvas.width  = cw;
    photoCanvas.height = ch;
    drawCanvas.width   = cw;
    drawCanvas.height  = ch;
    const ctx = photoCanvas.getContext('2d');
    if (facingMode === 'user') {
      ctx.translate(cw, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(video, cx, cy, cw, ch, 0, 0, cw, ch);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      ctx.drawImage(video, cx, cy, cw, ch, 0, 0, cw, ch);
    }
    toAnnotateMode();
  });

  // ── Drawing ──
  function getCanvasPos(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    const src  = e.touches ? e.touches[0] : e;
    return [
      (src.clientX - rect.left) * (canvas.width  / rect.width),
      (src.clientY - rect.top)  * (canvas.height / rect.height),
    ];
  }
  function drawStart(e) {
    e.preventDefault();
    isDrawing = true;
    [lastX, lastY] = getCanvasPos(e, drawCanvas);
  }
  function drawMove(e) {
    e.preventDefault();
    if (!isDrawing) return;
    const [x, y] = getCanvasPos(e, drawCanvas);
    const ctx = drawCanvas.getContext('2d');
    if (isErasing) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = Math.max(20, drawCanvas.width * 0.025);
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = drawColor;
      ctx.lineWidth   = Math.max(3, drawCanvas.width * 0.004);
    }
    ctx.lineCap  = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(x, y);
    ctx.stroke();
    [lastX, lastY] = [x, y];
  }
  function drawEnd(e) {
    if (!isDrawing) return;
    e.preventDefault();
    isDrawing = false;
    pushHistory();
  }

  drawCanvas.addEventListener('mousedown',  drawStart);
  drawCanvas.addEventListener('mousemove',  drawMove);
  drawCanvas.addEventListener('mouseup',    drawEnd);
  drawCanvas.addEventListener('mouseleave', drawEnd);
  drawCanvas.addEventListener('touchstart', drawStart, { passive: false });
  drawCanvas.addEventListener('touchmove',  drawMove,  { passive: false });
  drawCanvas.addEventListener('touchend',   drawEnd,   { passive: false });

  // ── Color / eraser ──
  colorDots.forEach(dot => {
    dot.addEventListener('click', () => {
      colorDots.forEach(d => d.classList.remove('active'));
      eraserBtn.classList.remove('active');
      dot.classList.add('active');
      drawColor = dot.dataset.color;
      isErasing = false;
      drawCanvas.style.cursor = 'crosshair';
      saveSettings({ drawColor });
    });
  });
  eraserBtn.addEventListener('click', () => {
    colorDots.forEach(d => d.classList.remove('active'));
    eraserBtn.classList.add('active');
    isErasing = true;
    drawCanvas.style.cursor = 'cell';
  });

  // ── Undo / redo ──
  function resetHistory() {
    history = [null]; // null = initial blank draw canvas
    historyStep = 0;
    updateUndoRedoButtons();
  }
  function pushHistory() {
    history = history.slice(0, historyStep + 1);
    history.push(drawCanvas.toDataURL());
    if (history.length > 25) history.shift();
    historyStep = history.length - 1;
    updateUndoRedoButtons();
  }
  function restoreHistory() {
    const ctx = drawCanvas.getContext('2d');
    ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    const snap = history[historyStep];
    if (!snap) { updateUndoRedoButtons(); return; }
    const img = new Image();
    img.onload = () => { ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height); ctx.drawImage(img, 0, 0); };
    img.src = snap;
    updateUndoRedoButtons();
  }
  function undo() { if (historyStep > 0) { historyStep--; restoreHistory(); } }
  function redo() { if (historyStep < history.length - 1) { historyStep++; restoreHistory(); } }
  function updateUndoRedoButtons() {
    undoBtn.disabled = historyStep <= 0;
    redoBtn.disabled = historyStep >= history.length - 1;
  }
  undoBtn.addEventListener('click', undo);
  redoBtn.addEventListener('click', redo);

  // ── Retake / done ──
  retakeBtn.addEventListener('click', () => toLiveMode());
  doneBtn.addEventListener('click', () => {
    const out = document.createElement('canvas');
    out.width  = photoCanvas.width;
    out.height = photoCanvas.height;
    const ctx  = out.getContext('2d');
    ctx.drawImage(photoCanvas, 0, 0);
    ctx.drawImage(drawCanvas,  0, 0);
    out.toBlob(blob => {
      const url = URL.createObjectURL(blob);
      photos.push({ blob, url });
      updateStrip();
      toLiveMode();
    }, 'image/jpeg', 0.92);
  });

  // ── Inject text into Claude's composer ──
  function injectComposerText(text) {
    if (!text) return;
    const composer = document.querySelector('[contenteditable="true"], div[role="textbox"]');
    if (!composer) return;
    composer.focus();
    try { document.execCommand('insertText', false, text); return; } catch {}
    try {
      const existing = composer.textContent || '';
      composer.textContent = existing + (existing ? ' ' : '') + text;
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    } catch {}
  }

  // ── Attach ──
  async function sendToChat() {
    if (!photos.length) return;
    const promptText = promptInput.value.trim();
    if (promptText) saveSettings({ lastPrompt: promptText });

    const files = photos.map((p, i) =>
      new File([p.blob], `photo-${Date.now()}-${i}.jpg`, { type: 'image/jpeg' })
    );
    const composer = document.querySelector('[contenteditable="true"], div[role="textbox"]');

    const finish = () => {
      if (promptText) setTimeout(() => injectComposerText(promptText), 200);
      close();
    };

    if (composer) {
      try {
        const dt = new DataTransfer();
        files.forEach(f => dt.items.add(f));
        composer.focus();
        const evt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        composer.dispatchEvent(evt);
        if (evt.defaultPrevented) { finish(); return; }
      } catch (e) { console.warn('[ClaudeCamera] paste strategy failed', e); }

      try {
        const dt = new DataTransfer();
        files.forEach(f => dt.items.add(f));
        const opts = { bubbles: true, cancelable: true, dataTransfer: dt };
        composer.dispatchEvent(new DragEvent('dragenter', opts));
        composer.dispatchEvent(new DragEvent('dragover',  opts));
        composer.dispatchEvent(new DragEvent('drop',      opts));
        finish(); return;
      } catch (e) { console.warn('[ClaudeCamera] drag strategy failed', e); }
    }

    try {
      for (const p of photos) {
        const pngBlob = await new Promise(res => {
          const tmp = document.createElement('canvas');
          const img = new Image();
          img.onload = () => {
            tmp.width = img.width; tmp.height = img.height;
            tmp.getContext('2d').drawImage(img, 0, 0);
            tmp.toBlob(res, 'image/png');
          };
          img.src = p.url;
        });
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        if (composer) { composer.focus(); await new Promise(r => setTimeout(r, 80)); document.execCommand('paste'); }
        await new Promise(r => setTimeout(r, 150));
      }
      finish(); return;
    } catch (e) { console.warn('[ClaudeCamera] clipboard strategy failed', e); }

    showError('Could not attach automatically. Press ⌘V to paste after closing.');
  }
  attachBtn.addEventListener('click', sendToChat);

  // ── Keyboard shortcuts ──
  function keyHandler(e) {
    if (e.key === 'Escape') { close(); return; }
    // Only when annotating
    if (mode !== 'annotate') return;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    }
  }
  document.addEventListener('keydown', keyHandler);

  // ── Close ──
  function close() {
    stopCamera();
    photos.forEach(p => URL.revokeObjectURL(p.url));
    document.removeEventListener('keydown', keyHandler);
    modal.remove();
  }
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);

  // Start
  toLiveMode();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

// ── Injection loop ──
let attempts = 0;
const interval = setInterval(() => {
  injectCameraButton();
  if (document.getElementById(BUTTON_ID) || ++attempts > 60) clearInterval(interval);
}, 500);
const observer = new MutationObserver(() => { if (!document.getElementById(BUTTON_ID)) injectCameraButton(); });
observer.observe(document.body, { childList: true, subtree: true });
