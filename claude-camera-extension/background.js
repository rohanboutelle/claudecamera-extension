'use strict';

const MAX_SHOTS = 20;

// ── Badge helpers ────────────────────────────────────────────
async function refreshBadge() {
  const { screenshots = [] } = await chrome.storage.local.get('screenshots');
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  chrome.action.setBadgeText({ text: screenshots.length ? String(screenshots.length) : '' });
}
function flashBadge(text, color, revert = 900) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(refreshBadge, revert);
}

chrome.runtime.onStartup.addListener(refreshBadge);
chrome.runtime.onInstalled.addListener(details => {
  refreshBadge();
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') });
  }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.screenshots) refreshBadge();
});

// ── Save a screenshot ────────────────────────────────────────
async function saveShot({ dataUrl, url, title }) {
  const { screenshots = [] } = await chrome.storage.local.get('screenshots');
  const shot = { id: Date.now(), dataUrl, url: url || '', title: title || '', timestamp: Date.now() };
  screenshots.unshift(shot);
  await chrome.storage.local.set({ screenshots: screenshots.slice(0, MAX_SHOTS) });
  flashBadge('✓', '#16a34a');
}

// ── Capture full visible tab ────────────────────────────────
async function captureFullTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 });
    await saveShot({ dataUrl, url: tab.url, title: tab.title });
  } catch (err) {
    console.error('[ClaudeCamera] full capture failed', err);
    flashBadge('!', '#dc2626', 1500);
  }
}

// ── Start region selector on a tab ──────────────────────────
async function startRegionCapture(tabId) {
  try {
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['region-selector.css'] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ['region-selector.js'] });
  } catch (err) {
    console.error('[ClaudeCamera] could not inject region selector', err);
    flashBadge('!', '#dc2626', 1500);
  }
}

// ── Crop a data URL to the selected region ──────────────────
async function cropDataUrl(dataUrl, rect) {
  const resp   = await fetch(dataUrl);
  const blob   = await resp.blob();
  const bitmap = await createImageBitmap(blob);

  // captureVisibleTab may return at device-pixel resolution; scale accordingly
  const scale = bitmap.width / rect.viewportWidth;
  const sx = Math.max(0, Math.round(rect.x * scale));
  const sy = Math.max(0, Math.round(rect.y * scale));
  const sw = Math.max(1, Math.round(rect.width  * scale));
  const sh = Math.max(1, Math.round(rect.height * scale));

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx    = canvas.getContext('2d');
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);

  const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  return await blobToDataUrl(outBlob);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ── Handle region selection result ──────────────────────────
async function handleRegionSelected(tab, rect) {
  try {
    const fullDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 92 });
    const cropped     = await cropDataUrl(fullDataUrl, rect);
    await saveShot({ dataUrl: cropped, url: rect.pageUrl || tab.url, title: rect.pageTitle || tab.title });
  } catch (err) {
    console.error('[ClaudeCamera] region capture failed', err);
    flashBadge('!', '#dc2626', 1500);
  }
}

// ── Message routing ─────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'start-region-capture') {
    startRegionCapture(msg.tabId);
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'capture-full-tab') {
    captureFullTab(msg.tabId);
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'region-selected' && sender.tab) {
    handleRegionSelected(sender.tab, msg.rect).then(() => sendResponse({ ok: true }));
    return true; // keep channel open for async response
  }
});
