mermaid.initialize({ startOnLoad: false, theme: 'default', flowchart: { htmlLabels: false } });

// ---- Constants ----
const PALETTE = [
  '#e74c3c', '#e67e22', '#f1c40f', '#2ecc71',
  '#1abc9c', '#3498db', '#9b59b6', '#e91e63',
  '#7f8c8d', '#000000',
];
const MAX_HISTORY = 30;

// ---- State ----
const state = {
  penColor: PALETTE[0],
  penWidth: 3,
  fontSize: 16,
};

// ---- DOM refs ----
const mermaidInput   = document.getElementById('mermaid-input');
const mermaidOutput  = document.getElementById('mermaid-output');
const canvas         = document.getElementById('annotation-canvas');
const ctx            = canvas.getContext('2d');
const viewportEl     = document.getElementById('viewport');
const scene          = document.getElementById('scene');
const inputPane      = document.getElementById('input-pane');
const btnPen         = document.getElementById('btn-pen');
const btnText        = document.getElementById('btn-text');
const btnClear       = document.getElementById('btn-clear');
const btnRender      = document.getElementById('btn-render');
const btnTogglePanel = document.getElementById('btn-toggle-panel');
const btnZoomReset   = document.getElementById('btn-zoom-reset');
const btnUndo        = document.getElementById('btn-undo');
const btnRedo        = document.getElementById('btn-redo');
const penWidthInput      = document.getElementById('pen-width');
const penWidthLabel      = document.getElementById('pen-width-label');
const fontSizeSelect     = document.getElementById('font-size');
const zoomInfo           = document.getElementById('zoom-info');
const paletteEl          = document.getElementById('color-palette');
const annotationOptions  = document.getElementById('annotation-options');
const penOptionsEl       = document.getElementById('pen-options');
const textOptionsEl      = document.getElementById('text-options');

// ---- Color palette ----
PALETTE.forEach(color => {
  const swatch = document.createElement('div');
  swatch.className = 'color-swatch' + (color === state.penColor ? ' active' : '');
  swatch.style.background = color;
  // 白は枠線で識別できるように
  if (color === '#ffffff') swatch.style.boxShadow = 'inset 0 0 0 1px #888';
  swatch.title = color;
  swatch.addEventListener('click', () => {
    state.penColor = color;
    paletteEl.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
    swatch.classList.add('active');
  });
  paletteEl.appendChild(swatch);
});

// ---- Mode: 'pan' | 'pen' | 'text' ----
let currentMode = 'pan';

function setMode(mode) {
  currentMode = mode;
  btnPen.classList.toggle('active',  mode === 'pen');
  btnText.classList.toggle('active', mode === 'text');
  canvas.style.pointerEvents = mode === 'pen' ? 'auto' : 'none';
  canvas.style.cursor        = mode === 'pen' ? 'crosshair' : 'default';
  viewportEl.style.cursor    = mode === 'text' ? 'text' : 'grab';
  if (mode !== 'text') deselectAll();

  // コンテキストに応じてオプションを出し分け
  annotationOptions.style.display = mode === 'pan' ? 'none' : 'flex';
  penOptionsEl.style.display      = mode === 'pen'  ? 'flex' : 'none';
  textOptionsEl.style.display     = mode === 'text' ? 'flex' : 'none';
}

// ---- Zoom / Pan ----
let zoom = 1, panX = 0, panY = 0;

function applyTransform() {
  scene.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  zoomInfo.textContent  = Math.round(zoom * 100) + '%';
}

// ---- History (Undo / Redo) ----
let undoStack = [];
let redoStack = [];

function getSnapshot() {
  return {
    canvasDataUrl: (canvas.width > 0 && canvas.height > 0)
      ? canvas.toDataURL('image/png')
      : null,
    textBoxData: Array.from(scene.querySelectorAll('.text-box-wrapper')).map(el => {
      const c = el.querySelector('.text-box-content');
      return {
        left:     el.style.left,
        top:      el.style.top,
        html:     c.innerHTML,
        color:    c.style.color,
        fontSize: c.style.fontSize,
      };
    }),
  };
}

async function applySnapshot(snapshot) {
  clearCanvas();
  if (snapshot.canvasDataUrl) {
    await new Promise(resolve => {
      const img = new Image();
      img.onload  = () => { ctx.drawImage(img, 0, 0); resolve(); };
      img.onerror = resolve;
      img.src = snapshot.canvasDataUrl;
    });
  }
  removeAllTextBoxes();
  snapshot.textBoxData.forEach(data => createTextBoxFromData(data));
}

function pushHistory() {
  undoStack.push(getSnapshot());
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

async function undo() {
  if (!undoStack.length) return;
  redoStack.push(getSnapshot());
  await applySnapshot(undoStack.pop());
  updateHistoryButtons();
}

async function redo() {
  if (!redoStack.length) return;
  undoStack.push(getSnapshot());
  await applySnapshot(redoStack.pop());
  updateHistoryButtons();
}

function initHistory() {
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
}

function updateHistoryButtons() {
  btnUndo.disabled = undoStack.length === 0;
  btnRedo.disabled = redoStack.length === 0;
}

// ---- PlantUML encoding ----
function _puml6bit(b) {
  if (b < 10) return String.fromCharCode(48 + b);
  b -= 10;
  if (b < 26) return String.fromCharCode(65 + b);
  b -= 26;
  if (b < 26) return String.fromCharCode(97 + b);
  b -= 26;
  if (b === 0) return '-';
  if (b === 1) return '_';
  return '?';
}

function _puml3bytes(b1, b2, b3) {
  return _puml6bit(b1 >> 2)
    + _puml6bit(((b1 & 0x3) << 4) | (b2 >> 4))
    + _puml6bit(((b2 & 0xf) << 2) | (b3 >> 6))
    + _puml6bit(b3 & 0x3f);
}

function encodePlantUML(text) {
  const utf8 = new TextEncoder().encode(text);
  const compressed = pako.deflateRaw(utf8, { level: 9 });
  let r = '';
  for (let i = 0; i < compressed.length; i += 3) {
    if (i + 2 === compressed.length) {
      r += _puml3bytes(compressed[i], compressed[i + 1], 0);
    } else if (i + 1 === compressed.length) {
      r += _puml3bytes(compressed[i], 0, 0);
    } else {
      r += _puml3bytes(compressed[i], compressed[i + 1], compressed[i + 2]);
    }
  }
  return r;
}

async function renderPlantUML(code) {
  const encoded = encodePlantUML(code);
  const url = `https://www.plantuml.com/plantuml/svg/${encoded}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`PlantUMLサーバーエラー: ${resp.status}`);
  const svgText = await resp.text();
  mermaidOutput.innerHTML = svgText;

  const svgEl = mermaidOutput.querySelector('svg');
  if (svgEl) {
    svgEl.style.maxWidth = 'none';
    const w = parseFloat(svgEl.getAttribute('width'))  || svgEl.offsetWidth;
    const h = parseFloat(svgEl.getAttribute('height')) || svgEl.offsetHeight;
    if (w > 0 && h > 0) {
      svgEl.setAttribute('width',  w);
      svgEl.setAttribute('height', h);
    }
  }
}

// ---- Diagram rendering ----
function getDiagramType(code) {
  // コード内容から自動判定（@startで始まる場合はPlantUML）
  if (code && code.startsWith('@start')) {
    setDiagramType('plantuml');
    return 'plantuml';
  }
  return document.querySelector('input[name="diagram-type"]:checked').value;
}

async function renderDiagram() {
  const code = mermaidInput.value.trim();
  if (!code) return;
  const type = getDiagramType(code);

  mermaidOutput.innerHTML = '';
  clearCanvas();
  removeAllTextBoxes();
  initHistory(); // 再描画でhistoryをリセット

  try {
    if (type === 'mermaid') {
      const id = 'mermaid-svg-' + Date.now();
      const { svg } = await mermaid.render(id, code);
      mermaidOutput.innerHTML = svg;

      const svgEl = mermaidOutput.querySelector('svg');
      if (svgEl) {
        svgEl.style.maxWidth = 'none';
        const vb = svgEl.viewBox.baseVal;
        if (vb && vb.width > 0) {
          svgEl.setAttribute('width',  vb.width);
          svgEl.setAttribute('height', vb.height);
        }
      }
    } else {
      await renderPlantUML(code);
    }

    syncCanvasSize();
    autoFitZoom();
  } catch (err) {
    mermaidOutput.innerHTML =
      `<pre style="color:red;padding:12px;background:#fff;">描画エラー:\n${err.message}</pre>`;
  }
}

function syncCanvasSize() {
  const svgEl = mermaidOutput.querySelector('svg');
  if (!svgEl) return;
  const w = parseFloat(svgEl.getAttribute('width'))  || svgEl.offsetWidth;
  const h = parseFloat(svgEl.getAttribute('height')) || svgEl.offsetHeight;
  if (w > 0 && h > 0) { canvas.width = w; canvas.height = h; }
}

function autoFitZoom() {
  const svgW = canvas.width,  svgH = canvas.height;
  const vpW  = viewportEl.clientWidth, vpH = viewportEl.clientHeight;
  if (!svgW || !svgH || !vpW || !vpH) return;
  zoom = Math.max(0.05, Math.min((vpW * 0.9) / svgW, (vpH * 0.9) / svgH));
  panX = (vpW - svgW * zoom) / 2;
  panY = (vpH - svgH * zoom) / 2;
  applyTransform();
}

// ---- Canvas ----
function clearCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function getCanvasPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (canvas.width  / rect.width),
    y: (e.clientY - rect.top)  * (canvas.height / rect.height),
  };
}

let isDrawing = false, lastDrawX = 0, lastDrawY = 0;

canvas.addEventListener('mousedown', (e) => {
  if (currentMode !== 'pen') return;
  pushHistory(); // ストローク開始前にスナップショット保存
  isDrawing = true;
  const { x, y } = getCanvasPos(e);
  lastDrawX = x;
  lastDrawY = y;
  ctx.beginPath();
  ctx.arc(x, y, state.penWidth / 2, 0, Math.PI * 2);
  ctx.fillStyle = state.penColor;
  ctx.fill();
});

// ---- Pan ----
let isPanning = false;
let panStartX = 0, panStartY = 0, panStartPanX = 0, panStartPanY = 0;
let panDragged = false;

viewportEl.addEventListener('mousedown', (e) => {
  if (currentMode !== 'pan') return;
  if (e.target.closest('.text-box-wrapper')) return;
  isPanning    = true;
  panDragged   = false;
  panStartX    = e.clientX;
  panStartY    = e.clientY;
  panStartPanX = panX;
  panStartPanY = panY;
  viewportEl.style.cursor = 'grabbing';
});

// ---- Window-level: mousemove ----
window.addEventListener('mousemove', (e) => {
  if (isPanning) {
    const dx = e.clientX - panStartX;
    const dy = e.clientY - panStartY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panDragged = true;
    panX = panStartPanX + dx;
    panY = panStartPanY + dy;
    applyTransform();
  }
  if (isDrawing) {
    const { x, y } = getCanvasPos(e);
    ctx.beginPath();
    ctx.moveTo(lastDrawX, lastDrawY);
    ctx.lineTo(x, y);
    ctx.strokeStyle = state.penColor;
    ctx.lineWidth   = state.penWidth;
    ctx.lineCap     = 'round';
    ctx.lineJoin    = 'round';
    ctx.stroke();
    lastDrawX = x;
    lastDrawY = y;
  }
});

window.addEventListener('mouseup', () => {
  if (isPanning) {
    isPanning = false;
    viewportEl.style.cursor = currentMode === 'text' ? 'text' : 'grab';
  }
  isDrawing = false;
});

// ---- Wheel ----
viewportEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const rect   = viewportEl.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    const prev = zoom;
    zoom = Math.max(0.05, Math.min(20, zoom * factor));
    panX = mx - (mx - panX) * (zoom / prev);
    panY = my - (my - panY) * (zoom / prev);
  } else {
    panX -= e.deltaX;
    panY -= e.deltaY;
  }
  applyTransform();
}, { passive: false });

// ---- Viewport click ----
viewportEl.addEventListener('click', (e) => {
  if (panDragged) { panDragged = false; return; }
  const onTextBox = e.target.closest('.text-box-wrapper');
  if (currentMode === 'text') {
    if (!onTextBox) placeTextBox(e.clientX, e.clientY);
  } else {
    if (!onTextBox) deselectAll();
  }
});

// ---- Text box ----
let selectedBox   = null;
let isEditingText = false;

function placeTextBox(clientX, clientY) {
  pushHistory();
  const vpRect = viewportEl.getBoundingClientRect();
  const x = (clientX - vpRect.left - panX) / zoom;
  const y = (clientY - vpRect.top  - panY) / zoom;

  const wrapper = document.createElement('div');
  wrapper.className = 'text-box-wrapper';
  wrapper.style.left = x + 'px';
  wrapper.style.top  = y + 'px';

  const content = document.createElement('div');
  content.className       = 'text-box-content';
  content.contentEditable  = 'false';
  content.spellcheck       = false;
  content.style.color      = state.penColor;
  content.style.fontSize   = state.fontSize + 'px';

  wrapper.appendChild(content);
  scene.appendChild(wrapper);
  attachTextBoxEvents(wrapper);

  selectBox(wrapper);
  enterEditMode(wrapper);
}

function createTextBoxFromData({ left, top, html, color, fontSize }) {
  const wrapper = document.createElement('div');
  wrapper.className  = 'text-box-wrapper';
  wrapper.style.left = left;
  wrapper.style.top  = top;

  const content = document.createElement('div');
  content.className        = 'text-box-content';
  content.contentEditable  = 'false';
  content.spellcheck       = false;
  content.style.color      = color;
  content.style.fontSize   = fontSize || '16px';
  content.innerHTML        = html;

  wrapper.appendChild(content);
  scene.appendChild(wrapper);
  attachTextBoxEvents(wrapper);
}

function attachTextBoxEvents(wrapper) {
  const content = wrapper.querySelector('.text-box-content');

  // シングルクリック → 選択
  wrapper.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!wrapper.classList.contains('editing')) selectBox(wrapper);
  });

  // ダブルクリック → 編集
  wrapper.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    enterEditMode(wrapper);
  });

  // mousedown: パン開始を阻止 + 選択中はドラッグ移動
  wrapper.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    if (wrapper.classList.contains('editing')) return;

    if (wrapper.classList.contains('selected')) {
      const sx = e.clientX, sy = e.clientY;
      const sl = parseFloat(wrapper.style.left) || 0;
      const st = parseFloat(wrapper.style.top)  || 0;
      let moved = false;

      const onMove = (me) => {
        if (!moved) { pushHistory(); moved = true; }
        wrapper.style.left = (sl + (me.clientX - sx) / zoom) + 'px';
        wrapper.style.top  = (st + (me.clientY - sy) / zoom) + 'px';
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup',   onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup',   onUp);
    }
  });

  // テキスト編集中のキー操作（グローバルショートカットをブロック）
  content.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); exitEditMode(); }
  });
}

function selectBox(wrapper) {
  deselectAll();
  selectedBox = wrapper;
  wrapper.classList.add('selected');
}

function enterEditMode(wrapper) {
  if (!wrapper.classList.contains('selected')) selectBox(wrapper);
  if (wrapper.classList.contains('editing')) return;
  pushHistory(); // 編集開始前にスナップショット保存
  isEditingText = true;
  wrapper.classList.add('editing');
  const content = wrapper.querySelector('.text-box-content');
  content.contentEditable = 'true';
  content.focus();
  const range = document.createRange();
  range.selectNodeContents(content);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function exitEditMode() {
  if (!selectedBox) return;
  isEditingText = false;
  selectedBox.classList.remove('editing');
  const content = selectedBox.querySelector('.text-box-content');
  content.contentEditable = 'false';
  if (content.textContent.trim() === '') {
    selectedBox.remove();
    selectedBox = null;
  }
}

function deselectAll() {
  if (isEditingText) exitEditMode();
  if (selectedBox) {
    selectedBox.classList.remove('selected', 'editing');
    selectedBox = null;
  }
  isEditingText = false;
}

function removeAllTextBoxes() {
  scene.querySelectorAll('.text-box-wrapper').forEach(el => el.remove());
  selectedBox   = null;
  isEditingText = false;
}

// ---- キーボードショートカット ----
window.addEventListener('keydown', (e) => {
  const inNativeInput = document.activeElement.tagName === 'TEXTAREA' ||
                        document.activeElement.tagName === 'INPUT';

  // Undo: Ctrl/Cmd+Z
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey && !inNativeInput) {
    e.preventDefault(); undo(); return;
  }
  // Redo: Ctrl/Cmd+Shift+Z または Ctrl/Cmd+Y
  if ((e.ctrlKey || e.metaKey) && ((e.key === 'z' && e.shiftKey) || e.key === 'y') && !inNativeInput) {
    e.preventDefault(); redo(); return;
  }

  // テキスト入力中・ネイティブ入力中はここで終了
  if (inNativeInput || isEditingText) return;

  // Delete/Backspace: 選択中のテキストボックスを削除
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBox) {
    e.preventDefault();
    pushHistory();
    selectedBox.remove();
    selectedBox = null;
    updateHistoryButtons();
    return;
  }

  if (e.key === 'Escape' && selectedBox) {
    deselectAll(); return;
  }

  if (e.key === 'Enter' && selectedBox) {
    e.preventDefault(); enterEditMode(selectedBox);
  }
});

// ---- Toolbar ----
btnPen.addEventListener('click',  () => setMode(currentMode === 'pen'  ? 'pan' : 'pen'));
btnText.addEventListener('click', () => setMode(currentMode === 'text' ? 'pan' : 'text'));

btnClear.addEventListener('click', () => {
  pushHistory();
  clearCanvas();
  removeAllTextBoxes();
});

btnRender.addEventListener('click', renderDiagram);
btnZoomReset.addEventListener('click', autoFitZoom);
btnUndo.addEventListener('click', undo);
btnRedo.addEventListener('click', redo);

btnTogglePanel.addEventListener('click', () => {
  const hidden = inputPane.classList.toggle('hidden');
  btnTogglePanel.textContent = hidden ? '▶ 入力欄' : '◀ 入力欄';
});

penWidthInput.addEventListener('input', (e) => {
  state.penWidth = Number(e.target.value);
  penWidthLabel.textContent = e.target.value;
});

fontSizeSelect.addEventListener('change', (e) => {
  state.fontSize = Number(e.target.value);
  if (selectedBox) {
    pushHistory();
    selectedBox.querySelector('.text-box-content').style.fontSize = state.fontSize + 'px';
  }
});

mermaidInput.addEventListener('input', () => {
  if (mermaidInput.value.trim() === '') {
    mermaidOutput.innerHTML = '';
    clearCanvas();
    removeAllTextBoxes();
    initHistory();
  }
});

// ---- Diagram type switch ----
const PLACEHOLDERS = {
  mermaid:  'Mermaid記法を入力して「描画」を押してください...',
  plantuml: 'PlantUML記法を入力して「描画」を押してください...',
};
document.querySelectorAll('input[name="diagram-type"]').forEach(radio => {
  radio.addEventListener('change', () => {
    mermaidInput.placeholder = PLACEHOLDERS[radio.value];
  });
});

function setDiagramType(type) {
  const radio = document.querySelector(`input[name="diagram-type"][value="${type}"]`);
  if (radio) {
    radio.checked = true;
    mermaidInput.placeholder = PLACEHOLDERS[type];
  }
}

// ---- Init ----
canvas.style.pointerEvents = 'none';
setMode('pan');
