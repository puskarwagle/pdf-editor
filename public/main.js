import { PDFHighlightViewer } from '@epam/pdf-highlighter-kit';
import '../node_modules/@epam/pdf-highlighter-kit/dist/pdf-highlight-viewer.css';
import * as pdfjsLib from 'pdfjs-dist';
import * as fontkit from 'fontkit';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js';

let viewer = null;
let pdfDoc = null;
let currentQuery = '';
let highlights = [];
let currentMatchIndex = -1;
let fontCache = {};

const pageInfo = document.getElementById('page-info');
const searchDisplay = document.getElementById('search-display');
const resultsList = document.getElementById('search-results-list');
const sidebar = document.getElementById('metadata-sidebar');
const metadataContent = document.getElementById('metadata-content');

const hlOpacityInput = document.getElementById('hl-opacity');
const hlModeInput = document.getElementById('hl-mode');

const DB_NAME = 'pdfjsEditorDB';
const STORE_NAME = 'files';

function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveFileToDB(arrayBuffer, name) {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({ id: 1, data: arrayBuffer, name: name });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function loadFileFromDB() {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function initViewer() {
  const container = document.getElementById('pdf-container');
  viewer = new PDFHighlightViewer();
  await viewer.init(container, {
    enableTextSelection: true,
    enableVirtualScrolling: true,
    interactionMode: 'hybrid',
    bboxOrigin: 'bottom-left'
  });

  viewer.addEventListener('pageChanged', (e) => {
    pageInfo.textContent = `Page ${e.currentPage} / ${pdfDoc ? pdfDoc.numPages : 0}`;
  });

  viewer.addEventListener('highlightClick', (e) => {
    currentMatchIndex = highlights.findIndex(h => h.id === e.termId);
    updateActiveUI();
  });

  viewer.addEventListener('zoomChanged', (e) => {
    currentScale = e.scale || 1.0;
    updateTextOverlays();
  });
}

async function loadPDF(arrayBuffer) {
  if (!viewer) await initViewer();
  currentScale = 1.0; // Reset scale on load
  const bufferForViewer = arrayBuffer.slice(0);
  const bufferForPdfJs = arrayBuffer.slice(0);
  
  await viewer.loadPDF(bufferForViewer);
  pdfDoc = await pdfjsLib.getDocument({ data: bufferForPdfJs }).promise;
  pageInfo.textContent = `Page 1 / ${pdfDoc.numPages}`;
  fontCache = {};
}

document.getElementById('file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const arrayBuffer = await file.arrayBuffer();
  await saveFileToDB(arrayBuffer, file.name);
  await loadPDF(arrayBuffer);
});

async function onBoot() {
  try {
    const saved = await loadFileFromDB();
    if (saved && saved.data) {
      await loadPDF(saved.data);
    }
  } catch (err) {
    console.error('Failed to load file on boot', err);
  }
}

let currentScale = 1.0;
let replacementText = '';
let replacementOverlays = [];

const performSearch = async () => {
  currentQuery = document.getElementById('search-input').value.trim();
  replacementText = document.getElementById('replace-input').value.trim();

  if (!currentQuery || !pdfDoc) {
    viewer.loadHighlights([]);
    highlights = [];
    clearOverlays();
    resultsList.innerHTML = '';
    resultsList.style.display = 'none';
    searchDisplay.textContent = 'No word selected';
    sidebar.style.display = 'none';
    return;
  }

  highlights = [];
  resultsList.innerHTML = '';
  const query = currentQuery.toLowerCase();
  
  // Use White for "Clean Slate" patching if replacement is active
  const hlColor = replacementText ? '#ffffff' : '#ff0000';
  const hlOpacity = replacementText ? 1.0 : hlOpacityInput.value / 100;
  const isPrecise = hlModeInput.checked;

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const [content, opList] = await Promise.all([
      page.getTextContent(),
      page.getOperatorList()
    ]);

    let currentFillRGB = [0, 0, 0];
    let currentStrokeRGB = [0, 0, 0];
    let currentTextRenderingMode = 0;
    let currentCharSpacing = 0;
    let currentWordSpacing = 0;
    let currentTextMatrix = [1, 0, 0, 1, 0, 0];
    
    const textMetadataArray = [];
    const getSafeArgs = (args) => {
      if (!args) return [];
      const arr = (args[0] !== undefined && args[0].length !== undefined && typeof args[0] !== 'string') ? args[0] : args;
      return Array.from(arr).map(v => (isNaN(Number(v)) ? 0 : Number(v)));
    };

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === pdfjsLib.OPS.setFillRGBColor) {
        const s = getSafeArgs(args);
        currentFillRGB = [s[0] || 0, s[1] || 0, s[2] || 0];
      } else if (fn === pdfjsLib.OPS.setFillGray) {
        const s = getSafeArgs(args);
        currentFillRGB = [s[0] || 0, s[0] || 0, s[0] || 0];
      } else if (fn === pdfjsLib.OPS.setFillCMYKColor) {
        const s = getSafeArgs(args);
        const c = s[0] || 0, m = s[1] || 0, y = s[2] || 0, k = s[3] || 0;
        currentFillRGB = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
      } else if (fn === pdfjsLib.OPS.setStrokeRGBColor) {
        const s = getSafeArgs(args);
        currentStrokeRGB = [s[0] || 0, s[1] || 0, s[2] || 0];
      } else if (fn === pdfjsLib.OPS.setStrokeGray) {
        const s = getSafeArgs(args);
        currentStrokeRGB = [s[0] || 0, s[0] || 0, s[0] || 0];
      } else if (fn === pdfjsLib.OPS.setStrokeCMYKColor) {
        const s = getSafeArgs(args);
        const c = s[0] || 0, m = s[1] || 0, y = s[2] || 0, k = s[3] || 0;
        currentStrokeRGB = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
      } else if (fn === pdfjsLib.OPS.setTextRenderingMode) {
        currentTextRenderingMode = args[0];
      } else if (fn === pdfjsLib.OPS.setCharSpacing) {
        currentCharSpacing = args[0];
      } else if (fn === pdfjsLib.OPS.setWordSpacing) {
        currentWordSpacing = args[0];
      } else if (fn === pdfjsLib.OPS.setTextMatrix) {
        currentTextMatrix = getSafeArgs(args);
      } else if (fn === pdfjsLib.OPS.showText || fn === pdfjsLib.OPS.showSpacedText) {
        textMetadataArray.push({
          fillColor: [...currentFillRGB],
          strokeColor: [...currentStrokeRGB],
          renderingMode: currentTextRenderingMode,
          charSpacing: currentCharSpacing,
          wordSpacing: currentWordSpacing,
          textMatrix: [...currentTextMatrix]
        });
      }
    }

    const findFontObj = (name) => {
      if (page.commonObjs.has(name)) return page.commonObjs.get(name);
      if (page.objs.has(name)) return page.objs.get(name);
      const stripped = name.replace(/^g_d\d+_/, '');
      if (page.commonObjs.has(stripped)) return page.commonObjs.get(stripped);
      if (page.objs.has(stripped)) return page.objs.get(stripped);
      return null;
    };

    content.items.forEach((item, itemIdx) => {
      const itemText = item.str;
      const lowerText = itemText.toLowerCase();
      let matchIdx = lowerText.indexOf(query);

      while (matchIdx !== -1) {
        const meta = textMetadataArray[itemIdx] || {
          fillColor: [0, 0, 0],
          strokeColor: [0, 0, 0],
          renderingMode: 0,
          charSpacing: 0,
          wordSpacing: 0,
          textMatrix: [1, 0, 0, 1, 0, 0]
        };

        const fontSize = Math.abs(item.transform[0]) || Math.abs(item.transform[3]) || 1;
        // OCR Skew & Rotation Tracking
        const rotationAngle = Math.atan2(item.transform[1], item.transform[0]);
        
        const cacheKey = `${pageNum}_${item.fontName}`;
        const fontObj = findFontObj(item.fontName);
        let font = fontCache[cacheKey];
        if (!font && fontObj && fontObj.data) {
          try {
            const createFont = fontkit.create || (fontkit.default && fontkit.default.create);
            if (createFont) {
              font = createFont(new Uint8Array(fontObj.data));
              fontCache[cacheKey] = font;
            }
          } catch (e) {
            console.warn(`Font parse failed`, e);
          }
        }

        let characters = [];
        let fontStatus = font ? "loaded" : "not_found";
        let xBase = item.transform[4];
        let yBase = item.transform[5];

        // Try layout with font, or fallback to estimation
        if (font && meta.renderingMode !== 3) {
          try {
            const run = font.layout(itemText);
            const unitsPerEm = font.unitsPerEm || 1000;
            let currentXOffset = 0;

            for (let i = 0; i < run.glyphs.length; i++) {
              const glyph = run.glyphs[i];
              const pos = run.positions[i];
              const textSpaceAdv = (pos.xAdvance || pos.advanceWidth || 0) / unitsPerEm;
              const adv = textSpaceAdv * fontSize;
              
              characters.push({
                char: itemText[i] || "",
                advanceWidth: adv,
                xOffset: xBase + currentXOffset,
                yOffset: yBase, // Simplification for bottom-left origin
                bbox: glyph.bbox
              });
              currentXOffset += adv;
            }
          } catch (e) {
            console.warn(`Font layout failed`, e);
            fontStatus = "layout_error";
          }
        }

        // Fallback for character positions if font layout failed or was skipped (e.g. mode 3)
        if (characters.length === 0 && itemText.length > 0) {
          const avgWidth = item.width / itemText.length;
          for (let i = 0; i < itemText.length; i++) {
            characters.push({
              char: itemText[i],
              advanceWidth: avgWidth,
              xOffset: xBase + (i * avgWidth),
              yOffset: yBase,
              lineHeight: item.height
            });
          }
        }

        let x1 = xBase;
        let y1 = yBase;
        let x2 = xBase + item.width;
        let y2 = yBase + item.height;

        if (isPrecise && characters.length > 0) {
          const matchChars = characters.slice(matchIdx, matchIdx + query.length);
          const firstChar = matchChars[0];
          const lastChar = matchChars[matchChars.length - 1];
          x1 = firstChar.xOffset;
          x2 = lastChar.xOffset + lastChar.advanceWidth;
        }

        // BBox Padding (1.1x)
        const width = x2 - x1;
        const height = y2 - y1;
        const cx = (x1 + x2) / 2;
        const cy = (y1 + y2) / 2;
        const paddedWidth = width * 1.1;
        const paddedHeight = height * 1.1;
        const px1 = cx - paddedWidth / 2;
        const py1 = cy - paddedHeight / 2;
        const px2 = cx + paddedWidth / 2;
        const py2 = cy + paddedHeight / 2;

        const fillLuminance = (0.2126 * meta.fillColor[0] + 0.7152 * meta.fillColor[1] + 0.0722 * meta.fillColor[2]);
        // Font Weight Estimation
        const fontWeight = fillLuminance < 0.3 ? 'bold' : 'normal';

        const id = `match-${pageNum}-${itemIdx}-${matchIdx}`;
        const hl = {
          id,
          bboxes: [{ page: pageNum, x1: px1, y1: py1, x2: px2, y2: py2 }],
          style: {
            backgroundColor: hlColor,
            opacity: hlOpacity,
          },
          metadata: {
            ...item,
            ...meta,
            pageNum,
            fontStatus,
            fontSize,
            rotationAngle,
            fontWeight,
            fillLuminance: fillLuminance.toFixed(4),
            strokeLuminance: (0.2126 * meta.strokeColor[0] + 0.7152 * meta.strokeColor[1] + 0.0722 * meta.strokeColor[2]).toFixed(4),
            characters: characters.length > 0 ? characters : undefined
          }
        };
        highlights.push(hl);

        const li = document.createElement('li');
        li.innerHTML = `<span>Page ${pageNum}: <strong>${itemText.substring(0, matchIdx)}<span style="color:#fff; background:#555;">${itemText.substring(matchIdx, matchIdx + query.length)}</span>${itemText.substring(matchIdx + query.length)}</strong></span>`;
        li.addEventListener('click', () => {
          currentMatchIndex = highlights.indexOf(hl);
          updateActiveUI(true);
        });
        resultsList.appendChild(li);

        matchIdx = lowerText.indexOf(query, matchIdx + 1); // Move to next match in SAME string
      }
    });
  }

  viewer.loadHighlights(highlights);
  updateTextOverlays();
  resultsList.style.display = highlights.length > 0 ? 'block' : 'none';
  currentMatchIndex = highlights.length > 0 ? 0 : -1;
  updateActiveUI();
};

function clearOverlays() {
  replacementOverlays.forEach(el => el.remove());
  replacementOverlays = [];
}

function updateTextOverlays() {
  clearOverlays();
  if (!replacementText || !viewer || !highlights.length) return;

  const mainContainer = document.getElementById('pdf-container');
  const scale = currentScale;

  highlights.forEach(hl => {
    const pageNum = hl.bboxes[0].page;
    const pageContainer = mainContainer.querySelector(`[data-page-number="${pageNum}"]`);
    if (!pageContainer) return;

    const bbox = hl.bboxes[0];
    const meta = hl.metadata;
    const pageHeight = pageContainer.clientHeight / scale;
    
    const el = document.createElement('div');
    el.className = 'replacement-text-overlay';
    el.textContent = replacementText;
    
    const x = bbox.x1 * scale;
    const y = (pageHeight - bbox.y2) * scale;
    const w = (bbox.x2 - bbox.x1) * scale;
    const h = (bbox.y2 - bbox.y1) * scale;

    Object.assign(el.style, {
      position: 'absolute',
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      pointerEvents: 'none',
      zIndex: 10,
      color: `rgb(${Math.round(meta.fillColor[0]*255)}, ${Math.round(meta.fillColor[1]*255)}, ${Math.round(meta.fillColor[2]*255)})`,
      fontSize: `${meta.fontSize * scale}px`,
      fontWeight: meta.fontWeight,
      fontFamily: 'Arial, sans-serif',
      transform: `rotate(${meta.rotationAngle}rad)`,
      whiteSpace: 'nowrap',
      overflow: 'hidden'
    });

    pageContainer.appendChild(el);
    replacementOverlays.push(el);
  });
}

function updateActiveUI(scrollToHighlight = false) {
  const listItems = resultsList.querySelectorAll('li');
  listItems.forEach(li => li.classList.remove('active'));

  // Reset all highlights to red/white and set the active one to green/blue
  highlights.forEach((h, idx) => {
    let color;
    if (replacementText) {
      color = (idx === currentMatchIndex) ? '#e6f3ff' : '#ffffff';
    } else {
      color = (idx === currentMatchIndex) ? '#00ff00' : '#ff0000';
    }
    viewer.updateHighlightStyle(h.id, { backgroundColor: color });
  });

  if (currentMatchIndex >= 0 && currentMatchIndex < highlights.length) {
    const activeHl = highlights[currentMatchIndex];
    if (listItems[currentMatchIndex]) {
      listItems[currentMatchIndex].classList.add('active');
      listItems[currentMatchIndex].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    searchDisplay.textContent = `Match ${currentMatchIndex + 1} of ${highlights.length} for "${currentQuery}"`;
    sidebar.style.display = 'block';
    
    const meta = activeHl.metadata;
    const renderingModes = ["Fill", "Stroke", "Fill+Stroke", "Invisible", "FillClip", "StrokeClip", "Fill+StrokeClip", "Clip"];
    const [fr, fg, fb] = meta.fillColor || [0, 0, 0];
    const fillColorStr = `rgb(${Math.round(fr * 255)}, ${Math.round(fg * 255)}, ${Math.round(fb * 255)})`;

    let charRows = '';
    if (meta.characters) {
      charRows = meta.characters.map((c, i) => `
        <tr style="${meta.str.toLowerCase().indexOf(currentQuery.toLowerCase()) <= i && i < meta.str.toLowerCase().indexOf(currentQuery.toLowerCase()) + currentQuery.length ? 'background: #333;' : ''}">
          <td>${c.char}</td>
          <td>${c.advanceWidth.toFixed(2)}</td>
          <td>${c.xOffset.toFixed(2)}</td>
          <td>${c.yOffset.toFixed(2)}</td>
        </tr>
      `).join('');
    }

    metadataContent.innerHTML = `
      <div class="meta-section">
        <div class="meta-section-title">Text Content</div>
        <div class="meta-row"><span class="meta-key">String</span><span class="meta-val" style="color:#fff; font-weight:bold;">${meta.str}</span></div>
        <div class="meta-row"><span class="meta-key">Page</span><span class="meta-val">${meta.pageNum}</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Font & Typography</div>
        <div class="meta-row"><span class="meta-key">Font Name</span><span class="meta-val">${meta.fontName}</span></div>
        <div class="meta-row"><span class="meta-key">Font Status</span><span class="meta-val" style="color:${meta.fontStatus === 'loaded' ? '#0f0' : '#f44'}">${meta.fontStatus}</span></div>
        <div class="meta-row"><span class="meta-key">Font Size</span><span class="meta-val">${meta.fontSize.toFixed(2)}pt</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Geometry</div>
        <div class="meta-row"><span class="meta-key">Dimensions</span><span class="meta-val">${meta.width.toFixed(2)} x ${meta.height.toFixed(2)}</span></div>
        <div class="meta-row"><span class="meta-key">Transform</span><span class="meta-val" style="font-size: 10px;">[${meta.transform.map(n => n.toFixed(1)).join(', ')}]</span></div>
        <div class="meta-row"><span class="meta-key">Rotation</span><span class="meta-val">${(meta.rotationAngle * 180 / Math.PI).toFixed(1)}°</span></div>
        <div class="meta-row"><span class="meta-key">Font Weight</span><span class="meta-val">${meta.fontWeight}</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Colors & Rendering</div>
        <div class="meta-row"><span class="meta-key">Mode</span><span class="meta-val">${meta.renderingMode} (${renderingModes[meta.renderingMode] || '?'})</span></div>
        <div class="meta-row"><span class="meta-key">Fill Color</span><span class="meta-val color-swatch-wrapper"><span class="color-swatch" style="background-color: ${fillColorStr}"></span>${fillColorStr} (L: ${meta.fillLuminance})</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Character Breakdown</div>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:9px; color:#ccc; text-align:left;">
            <thead style="border-bottom:1px solid #444; color:#888;">
              <tr><th>Ch</th><th>Adv</th><th>X</th><th>Y</th></tr>
            </thead>
            <tbody>${charRows}</tbody>
          </table>
        </div>
      </div>
    `;

    if (scrollToHighlight) {
      viewer.goToHighlight(activeHl.id);
    }
  } else {
    searchDisplay.textContent = highlights.length === 0 ? `No matches found for "${currentQuery}"` : 'No word selected';
    sidebar.style.display = 'none';
  }
}

document.getElementById('search-btn').addEventListener('click', performSearch);
document.getElementById('replace-btn').addEventListener('click', performSearch);
document.getElementById('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') performSearch();
});
document.getElementById('replace-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') performSearch();
});

[hlOpacityInput, hlModeInput].forEach(input => {
  input.addEventListener('change', performSearch);
});

document.getElementById('prev-match-btn').addEventListener('click', () => {
  if (highlights.length > 0) {
    currentMatchIndex = (currentMatchIndex - 1 + highlights.length) % highlights.length;
    updateActiveUI(true);
  }
});

document.getElementById('next-match-btn').addEventListener('click', () => {
  if (highlights.length > 0) {
    currentMatchIndex = (currentMatchIndex + 1) % highlights.length;
    updateActiveUI(true);
  }
});

document.getElementById('page-prev-btn').addEventListener('click', () => {
  if (viewer && pdfDoc) {
    const current = viewer.currentPage || 1;
    if (current > 1) viewer.setPage(current - 1);
  }
});

document.getElementById('page-next-btn').addEventListener('click', () => {
  if (viewer && pdfDoc) {
    const current = viewer.currentPage || 1;
    if (current < pdfDoc.numPages) viewer.setPage(current + 1);
  }
});

document.getElementById('copy-metadata-btn').addEventListener('click', async () => {
  if (currentMatchIndex >= 0 && currentMatchIndex < highlights.length) {
    const meta = highlights[currentMatchIndex].metadata;
    try {
      await navigator.clipboard.writeText(JSON.stringify(meta, null, 2));
      const btn = document.getElementById('copy-metadata-btn');
      btn.textContent = 'Copied JSON!';
      setTimeout(() => { btn.textContent = 'Copy Metadata (JSON)'; }, 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  }
});

onBoot();
