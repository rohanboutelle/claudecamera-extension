'use strict';

const gallery  = document.getElementById('gallery');
const countEl  = document.getElementById('count');
const clearBtn = document.getElementById('clear-all');

async function getShots() {
  const { screenshots = [] } = await chrome.storage.local.get('screenshots');
  return screenshots;
}

function emptyState() {
  return `<div class="empty">
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <circle cx="8.5" cy="8.5" r="1.5"/>
      <polyline points="21 15 16 10 5 21"/>
    </svg>
    <div>No screenshots saved yet.<br>Use the buttons above to capture.</div>
  </div>`;
}

async function render() {
  const shots = await getShots();
  countEl.textContent = shots.length;
  clearBtn.disabled = !shots.length;
  if (!shots.length) { gallery.innerHTML = emptyState(); return; }

  gallery.innerHTML = '';
  shots.forEach(shot => {
    const card = document.createElement('div');
    card.className = 'thumb-card';
    card.title = shot.title || 'Screenshot';
    card.innerHTML = `<img src="${shot.dataUrl}" alt="Screenshot">
      <button class="del" title="Delete">&times;</button>`;
    card.querySelector('.del').addEventListener('click', async (e) => {
      e.stopPropagation();
      const shots = await getShots();
      await chrome.storage.local.set({ screenshots: shots.filter(s => s.id !== shot.id) });
      render();
    });
    // Clicking the thumbnail opens it full-size in a new tab
    card.querySelector('img').addEventListener('click', () => {
      const w = window.open('');
      if (w) w.document.write(`<img src="${shot.dataUrl}" style="max-width:100%">`);
    });
    gallery.appendChild(card);
  });
}

document.getElementById('capture-region').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await chrome.runtime.sendMessage({ type: 'start-region-capture', tabId: tab.id });
  window.close();
});

document.getElementById('capture-full').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await chrome.runtime.sendMessage({ type: 'capture-full-tab', tabId: tab.id });
  window.close();
});

clearBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({ screenshots: [] });
  render();
});

render();
