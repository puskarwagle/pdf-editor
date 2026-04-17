import * as pdfjsLib from 'pdfjs-dist';
import * as fontkit from 'fontkit';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js';

let pdfDoc = null;
let currentPage = 1;
let currentQuery = '';
let matchElements = [];
let currentMatchIndex = -1;
let fontCache = {};

const canvas = document.getElementById('pdf-canvas');
const ctx = canvas.getContext('2d');
const textLayer = document.getElementById('text-layer');
const pageInfo = document.getElementById('page-info');
const searchDisplay = document.getElementById('search-display');
const resultsList = document.getElementById('search-results-list');
const sidebar = document.getElementById('metadata-sidebar');
const metadataContent = document.getElementById('metadata-content');

const hlColorInput = document.getElementById('hl-color');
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

document.getElementById('file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const arrayBuffer = await file.arrayBuffer();
  await saveFileToDB(arrayBuffer, file.name);
  pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  currentPage = 1;
  fontCache = {};
  await renderPage(currentPage);
});

async function onBoot() {
  try {
    const saved = await loadFileFromDB();
    if (saved && saved.data) {
      pdfDoc = await pdfjsLib.getDocument({ data: saved.data }).promise;
      currentPage = 1;
      fontCache = {};
      await renderPage(currentPage);
    }
  } catch (err) {
    console.error('Failed to load file on boot', err);
  }
}

onBoot();

async function renderPage(pageNum) {
  if (!pdfDoc) return;
  const page = await pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: 1.5 });

  canvas.width = viewport.width;
  canvas.height = viewport.height;
  textLayer.style.width = viewport.width + 'px';
  textLayer.style.height = viewport.height + 'px';

  await page.render({ canvasContext: ctx, viewport }).promise;

  pageInfo.textContent = `Page ${pageNum} / ${pdfDoc.numPages}`;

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

  content.items.forEach((item, index) => {
    item.metadata = textMetadataArray[index] || {
      fillColor: [0, 0, 0],
      strokeColor: [0, 0, 0],
      renderingMode: 0,
      charSpacing: 0,
      wordSpacing: 0,
      textMatrix: [1, 0, 0, 1, 0, 0]
    };
  });

  clearHighlights();
  if (currentQuery) {
    highlight(content, viewport, page, pageNum);
    if (matchElements.length > 0) {
      currentMatchIndex = 0;
      updateActiveHighlight();
    }
  }
}

function highlight(content, viewport, page, pageNum) {
  const query = currentQuery.toLowerCase();
  matchElements = [];
  resultsList.innerHTML = '';
  
  const hlColor = hlColorInput.value;
  const hlOpacity = hlOpacityInput.value / 100;
  const isPrecise = hlModeInput.checked;

  const findFontObj = (name) => {
    if (!page) return null;
    if (page.commonObjs.has(name)) return page.commonObjs.get(name);
    if (page.objs.has(name)) return page.objs.get(name);
    
    const stripped = name.replace(/^g_d\d+_/, '');
    if (page.commonObjs.has(stripped)) return page.commonObjs.get(stripped);
    if (page.objs.has(stripped)) return page.objs.get(stripped);

    const match = name.match(/f\d+$/);
    if (match) {
      const shortName = match[0];
      if (page.commonObjs.has(shortName)) return page.commonObjs.get(shortName);
      if (page.objs.has(shortName)) return page.objs.get(shortName);
    }
    return null;
  };

  content.items.forEach((item, itemIdx) => {
    const matchStart = item.str.toLowerCase().indexOf(query);
    if (matchStart !== -1) {
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontSize = Math.abs(item.transform[0]) || Math.abs(item.transform[3]) || 1;
      const meta = item.metadata || {};
      const isInvisible = meta.renderingMode === 3;
      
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
          console.warn(`On-the-fly font parse failed for ${item.fontName}:`, e);
        }
      }

      let highlightLeft = tx[4];
      let highlightTop = tx[5] - item.height * viewport.scale;
      let highlightWidth = item.width * viewport.scale;
      let highlightHeight = item.height * viewport.scale;
      
      const characters = [];
      let fontStatus = font ? "loaded" : "not_found";
      let layoutSuccess = false;
      const avgWidth = item.str.length > 0 ? (item.width / item.str.length) : 0;
      
      if (font && !isInvisible) {
        try {
          const run = font.layout(item.str);
          const unitsPerEm = font.unitsPerEm || 1000;
          const chars = Array.from(item.str);
          let currentTextSpaceX = 0;

          for (let i = 0; i < run.glyphs.length; i++) {
            const glyph = run.glyphs[i];
            const pos = run.positions[i];
            const char = chars[i] || "";
            
            const scale = fontSize / unitsPerEm;
            let gId = glyph.id;
            let gName = glyph.name;
            
            let fontUnitsAdv = pos.xAdvance !== undefined ? pos.xAdvance : (pos.advanceWidth !== undefined ? pos.advanceWidth : 0);
            let textSpaceAdv = fontUnitsAdv / unitsPerEm;

            if (gId === 0 && fontObj && fontObj.widths) {
              let code = char.charCodeAt(0);
              if (fontObj.unicodeToCode && fontObj.unicodeToCode[code] !== undefined) {
                code = fontObj.unicodeToCode[code];
              }
              const w = fontObj.widths[code];
              if (w !== undefined) {
                textSpaceAdv = w / 1000;
                fontStatus = "Encoded (No Glyph Data)";
              }
            }
            
            let adv = textSpaceAdv * fontSize * viewport.scale;

            const charMatrix = [1, 0, 0, 1, currentTextSpaceX, 0];
            const charItemTransform = pdfjsLib.Util.transform(item.transform, charMatrix);
            const charTx = pdfjsLib.Util.transform(viewport.transform, charItemTransform);
            
            let ascentTextSpace = (font.ascent || 0) / unitsPerEm;
            let descentTextSpace = (font.descent || 0) / unitsPerEm; // descent is usually negative
            
            let yOffset = charTx[5] - (ascentTextSpace * fontSize * viewport.scale);
            let itemLineHeight = (ascentTextSpace - descentTextSpace) * fontSize * viewport.scale;
            if (isInvisible) {
               itemLineHeight = fontSize * 0.8 * viewport.scale;
               yOffset = charTx[5] - itemLineHeight;
            }
            
            const bbox = glyph.bbox;
            let xMin = (bbox.minX || 0) * scale * viewport.scale;
            let yMin = (bbox.minY || 0) * scale * viewport.scale;
            let xMax = (bbox.maxX || 0) * scale * viewport.scale;
            let yMax = (bbox.maxY || 0) * scale * viewport.scale;

            if (xMin === 0 && xMax === 0 && yMin === 0 && yMax === 0) {
              xMin = 0; yMin = 0;
              xMax = adv; yMax = itemLineHeight;
            }

            characters.push({
              char,
              glyphId: gId,
              name: gName,
              advanceWidth: adv,
              xOffset: charTx[4],
              yOffset: yOffset,
              lineHeight: itemLineHeight,
              bbox: { xMin, yMin, xMax, yMax }
            });
            
            currentTextSpaceX += textSpaceAdv;
          }
          layoutSuccess = characters.length > 0;
          if (!layoutSuccess && item.str.length > 0) fontStatus = "parse_error";
        } catch (e) {
          console.warn(`Font layout failed for ${item.fontName}:`, e);
          fontStatus = "layout_error";
        }
      }

      if (!layoutSuccess && item.str.length > 0) {
        const fallbackAdv = (item.width * viewport.scale) / item.str.length;
        for (let i = 0; i < item.str.length; i++) {
          const charMatrix = [1, 0, 0, 1, i * avgWidth / fontSize, 0];
          const charItemTransform = pdfjsLib.Util.transform(item.transform, charMatrix);
          const charTx = pdfjsLib.Util.transform(viewport.transform, charItemTransform);
          let charHeight = item.height * viewport.scale;
          let yOffset = charTx[5] - charHeight * 0.8;
          if (isInvisible) {
             charHeight = fontSize * 0.8 * viewport.scale;
             yOffset = charTx[5] - charHeight;
          }
          
          characters.push({
             char: item.str[i],
             glyphId: 0,
             name: 'fallback',
             advanceWidth: fallbackAdv,
             xOffset: charTx[4],
             yOffset: yOffset,
             lineHeight: charHeight,
             bbox: { xMin: 0, yMin: 0, xMax: fallbackAdv, yMax: charHeight }
          });
        }
        fontStatus = isInvisible ? "invisible_fallback" : "fallback";
      }

      if (characters.length > 0) {
          highlightTop = characters[0].yOffset;
          highlightHeight = characters[0].lineHeight;
      }

      if (isPrecise && characters.length > 0) {
         const matchChars = characters.slice(matchStart, matchStart + query.length);
         const matchWidth = matchChars.reduce((sum, c) => sum + c.advanceWidth, 0);
         highlightLeft = characters[matchStart].xOffset;
         highlightWidth = matchWidth;
         highlightTop = characters[matchStart].yOffset;
         highlightHeight = characters[matchStart].lineHeight;
      }

      const div = document.createElement('div');
      div.className = 'highlight';
      div.style.left = `${highlightLeft}px`;
      div.style.top = `${highlightTop}px`;
      div.style.width = `${highlightWidth}px`;
      div.style.height = `${highlightHeight + 2}px`;
      div.style.backgroundColor = hlColor;
      div.style.opacity = hlOpacity;
      
      const itemMeta = item.metadata;
      const [fr, fg, fb] = itemMeta.fillColor;
      const [sr, sg, sb] = itemMeta.strokeColor;
      const fillColorStr = `rgb(${Math.round(fr * 255)}, ${Math.round(fg * 255)}, ${Math.round(fb * 255)})`;
      const strokeColorStr = `rgb(${Math.round(sr * 255)}, ${Math.round(sg * 255)}, ${Math.round(sb * 255)})`;

      let sampledColorStr = '';
      let sampledLuminance = '';
      if (itemMeta.renderingMode === 3 || (fr === 0 && fg === 0 && fb === 0)) {
        try {
          const sX = Math.floor(highlightLeft);
          const sY = Math.floor(highlightTop);
          const sW = Math.max(1, Math.ceil(highlightWidth));
          const sH = Math.max(1, Math.ceil(highlightHeight));
          
          if (sX >= 0 && sY >= 0 && sX + sW <= canvas.width && sY + sH <= canvas.height) {
            const imageData = ctx.getImageData(sX, sY, sW, sH);
            const data = imageData.data;
            let darkest = [255, 255, 255];
            let minSum = 765;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i], g = data[i+1], b = data[i+2];
              const sum = r + g + b;
              if (sum < minSum) { minSum = sum; darkest = [r, g, b]; }
            }
            sampledColorStr = `rgb(${darkest[0]}, ${darkest[1]}, ${darkest[2]})`;
            sampledLuminance = (0.2126 * (darkest[0] / 255) + 0.7152 * (darkest[1] / 255) + 0.0722 * (darkest[2] / 255)).toFixed(4);
          }
        } catch (e) {}
      }

      const metaObj = {
        font: item.fontName,
        fontStatus: fontStatus,
        size: fontSize,
        transform: item.transform,
        dir: item.dir,
        width: item.width,
        height: item.height,
        hasEol: item.hasEOL,
        fillColor: fillColorStr,
        fillLuminance: (0.2126 * fr + 0.7152 * fg + 0.0722 * fb).toFixed(4),
        strokeColor: strokeColorStr,
        strokeLuminance: (0.2126 * sr + 0.7152 * sg + 0.0722 * sb).toFixed(4),
        renderingMode: meta.renderingMode,
        charSpacing: meta.charSpacing,
        wordSpacing: meta.wordSpacing,
        textMatrix: meta.textMatrix,
        sampledColor: sampledColorStr,
        sampledLuminance: sampledLuminance,
        str: item.str,
        characters: characters.length > 0 ? characters : undefined
      };
      div.dataset.meta = JSON.stringify(metaObj);

      div.addEventListener('click', (e) => {
        e.stopPropagation();
        currentMatchIndex = matchElements.indexOf(div);
        updateActiveHighlight();
      });

      textLayer.appendChild(div);
      matchElements.push(div);

      const li = document.createElement('li');
      li.innerHTML = `<span>Match ${matchElements.length}: <strong>${item.str}</strong></span> <span style="font-size: 11px; opacity: 0.7;">${item.fontName}</span>`;
      li.addEventListener('click', () => {
        currentMatchIndex = matchElements.indexOf(div);
        updateActiveHighlight();
      });
      resultsList.appendChild(li);
    }
  });

  resultsList.style.display = matchElements.length > 0 ? 'block' : 'none';
}

function updateActiveHighlight() {
  matchElements.forEach((el) => el.classList.remove('active-highlight'));
  const listItems = resultsList.querySelectorAll('li');
  listItems.forEach(li => li.classList.remove('active'));

  if (currentMatchIndex >= 0 && currentMatchIndex < matchElements.length) {
    const activeEl = matchElements[currentMatchIndex];
    activeEl.classList.add('active-highlight');
    activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    
    if (listItems[currentMatchIndex]) {
      listItems[currentMatchIndex].classList.add('active');
      listItems[currentMatchIndex].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    searchDisplay.textContent = `Match ${currentMatchIndex + 1} of ${matchElements.length} for "${currentQuery}"`;
    sidebar.style.display = 'block';
    
    const meta = JSON.parse(activeEl.dataset.meta);
    const renderingModes = ["Fill", "Stroke", "Fill+Stroke", "Invisible", "FillClip", "StrokeClip", "Fill+StrokeClip", "Clip"];
    const formatMatrix = (m) => `[sX: ${m[0].toFixed(2)}, skX: ${m[1].toFixed(2)}, skY: ${m[2].toFixed(2)}, sY: ${m[3].toFixed(2)}, tX: ${m[4].toFixed(2)}, tY: ${m[5].toFixed(2)}]`;

    let charRows = '';
    if (meta.characters) {
      charRows = meta.characters.map(c => `
        <tr>
          <td>${c.char}</td>
          <td>${c.glyphId}</td>
          <td title="${c.name || ''}">${(c.name || '').substring(0, 8)}</td>
          <td>${c.advanceWidth.toFixed(2)}</td>
          <td>${c.xOffset.toFixed(2)}</td>
          <td>${c.yOffset.toFixed(2)}</td>
          <td>${c.bbox.xMin.toFixed(2)}</td>
          <td>${c.bbox.xMax.toFixed(2)}</td>
        </tr>
      `).join('');
    }

    metadataContent.innerHTML = `
      <div class="meta-section">
        <div class="meta-section-title">Text Content</div>
        <div class="meta-row"><span class="meta-key">String</span><span class="meta-val" style="color:#fff; font-weight:bold;">${meta.str}</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Font & Typography</div>
        <div class="meta-row"><span class="meta-key">Font Name</span><span class="meta-val">${meta.font}</span></div>
        <div class="meta-row"><span class="meta-key">Font Status</span><span class="meta-val" style="color:${meta.fontStatus === 'loaded' ? '#0f0' : '#f44'}">${meta.fontStatus}</span></div>
        <div class="meta-row"><span class="meta-key">Font Size</span><span class="meta-val">${meta.size.toFixed(2)}pt</span></div>
        <div class="meta-row"><span class="meta-key">Char Spacing</span><span class="meta-val">${meta.charSpacing}</span></div>
        <div class="meta-row"><span class="meta-key">Word Spacing</span><span class="meta-val">${meta.wordSpacing}</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Geometry</div>
        <div class="meta-row"><span class="meta-key">Dimensions</span><span class="meta-val">${meta.width.toFixed(2)} x ${meta.height.toFixed(2)}</span></div>
        <div class="meta-section-title" style="margin-top:10px; border:none; color:#666;">Transform Matrix</div>
        <div style="font-size:10px; color:#aaa; line-height:1.4;">${formatMatrix(meta.transform)}</div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Colors & Rendering</div>
        <div class="meta-row"><span class="meta-key">Mode</span><span class="meta-val">${meta.renderingMode} (${renderingModes[meta.renderingMode] || '?'})</span></div>
        <div class="meta-row"><span class="meta-key">Fill Color</span><span class="meta-val color-swatch-wrapper"><span class="color-swatch" style="background-color: ${meta.fillColor}"></span>${meta.fillColor}</span></div>
        ${meta.sampledColor ? `<div class="meta-row"><span class="meta-key">Sampled Color</span><span class="meta-val color-swatch-wrapper"><span class="color-swatch" style="background-color: ${meta.sampledColor}"></span>${meta.sampledColor} (L: ${meta.sampledLuminance})</span></div>` : ''}
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Character Breakdown</div>
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:9px; color:#ccc; text-align:left;">
            <thead style="border-bottom:1px solid #444; color:#888;">
              <tr><th>Ch</th><th>GID</th><th>Name</th><th>Adv</th><th>X</th><th>Y</th><th>xMin</th><th>xMax</th></tr>
            </thead>
            <tbody>${charRows}</tbody>
          </table>
        </div>
      </div>
    `;
  } else {
    searchDisplay.textContent = `No matches found for "${currentQuery}"`;
    sidebar.style.display = 'none';
  }
}

document.getElementById('copy-metadata-btn').addEventListener('click', async () => {
  if (currentMatchIndex >= 0 && currentMatchIndex < matchElements.length) {
    const metaStr = matchElements[currentMatchIndex].dataset.meta;
    const metaObj = JSON.parse(metaStr);
    try {
      await navigator.clipboard.writeText(JSON.stringify(metaObj, null, 2));
      const btn = document.getElementById('copy-metadata-btn');
      const originalText = btn.textContent;
      btn.textContent = 'Copied JSON!';
      setTimeout(() => { btn.textContent = originalText; }, 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  }
});

function clearHighlights() {
  textLayer.innerHTML = '';
  matchElements = [];
  resultsList.innerHTML = '';
  resultsList.style.display = 'none';
  currentMatchIndex = -1;
}

const performSearch = async () => {
  currentQuery = document.getElementById('search-input').value.trim();
  if (!currentQuery) {
    searchDisplay.textContent = 'No word selected';
    clearHighlights();
    return;
  }
  await renderPage(currentPage);
};

document.getElementById('search-btn').addEventListener('click', performSearch);
document.getElementById('search-input').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') await performSearch();
});

[hlColorInput, hlOpacityInput, hlModeInput].forEach(input => {
  input.addEventListener('change', performSearch);
});

document.getElementById('prev-match-btn').addEventListener('click', () => {
  if (matchElements.length > 0) {
    currentMatchIndex = (currentMatchIndex - 1 + matchElements.length) % matchElements.length;
    updateActiveHighlight();
  }
});

document.getElementById('next-match-btn').addEventListener('click', () => {
  if (matchElements.length > 0) {
    currentMatchIndex = (currentMatchIndex + 1) % matchElements.length;
    updateActiveHighlight();
  }
});

document.getElementById('page-prev-btn').addEventListener('click', async () => {
  if (pdfDoc && currentPage > 1) { 
    currentPage--; 
    await renderPage(currentPage); 
  }
});

document.getElementById('page-next-btn').addEventListener('click', async () => {
  if (pdfDoc && currentPage < pdfDoc.numPages) { 
    currentPage++; 
    await renderPage(currentPage); 
  }
});
