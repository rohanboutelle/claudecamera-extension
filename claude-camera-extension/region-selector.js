(() => {
  if (window.__ccamRegionActive) return;
  window.__ccamRegionActive = true;

  const overlay = document.createElement('div');
  overlay.id = 'ccam-region-overlay';
  overlay.innerHTML = `
    <div class="ccam-region-hint">Drag to select a region &nbsp;·&nbsp; <kbd>Esc</kbd> to cancel</div>
    <div class="ccam-region-box" style="display:none"></div>
    <div class="ccam-region-dims" style="display:none"></div>`;
  document.documentElement.appendChild(overlay);

  const box  = overlay.querySelector('.ccam-region-box');
  const dims = overlay.querySelector('.ccam-region-dims');

  let startX = 0, startY = 0, dragging = false;

  function cleanup() {
    window.__ccamRegionActive = false;
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
  }
  document.addEventListener('keydown', onKey);

  overlay.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    box.style.display = 'block';
    box.style.left = startX + 'px';
    box.style.top  = startY + 'px';
    box.style.width = '0px';
    box.style.height = '0px';
    dims.style.display = 'block';
    e.preventDefault();
  });

  overlay.addEventListener('mousemove', e => {
    if (!dragging) return;
    const x = Math.min(startX, e.clientX);
    const y = Math.min(startY, e.clientY);
    const w = Math.abs(e.clientX - startX);
    const h = Math.abs(e.clientY - startY);
    box.style.left   = x + 'px';
    box.style.top    = y + 'px';
    box.style.width  = w + 'px';
    box.style.height = h + 'px';
    // Pin dims badge inside viewport, just outside bottom-right of selection
    const dimX = Math.min(x + w + 8, window.innerWidth - 90);
    const dimY = Math.min(y + h + 8, window.innerHeight - 28);
    dims.style.left  = dimX + 'px';
    dims.style.top   = dimY + 'px';
    dims.textContent = `${Math.round(w)} × ${Math.round(h)}`;
  });

  overlay.addEventListener('mouseup', e => {
    if (!dragging) return;
    dragging = false;
    const rect = {
      x: parseFloat(box.style.left),
      y: parseFloat(box.style.top),
      width:  parseFloat(box.style.width),
      height: parseFloat(box.style.height),
      viewportWidth:  window.innerWidth,
      viewportHeight: window.innerHeight,
      pageUrl: location.href,
      pageTitle: document.title,
    };
    if (rect.width < 5 || rect.height < 5) { cleanup(); return; }

    // Briefly hide overlay so it doesn't appear in the captured image
    overlay.style.visibility = 'hidden';
    setTimeout(() => {
      chrome.runtime.sendMessage({ type: 'region-selected', rect }, () => {
        cleanup();
      });
    }, 50);
  });
})();
