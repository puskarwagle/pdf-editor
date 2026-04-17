import { PDFHighlightViewer } from '@epam/pdf-highlighter-kit';
import '../node_modules/@epam/pdf-highlighter-kit/dist/pdf-highlight-viewer.css';
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js';

let viewer = null;
let pdfDoc = null;
let currentQuery = '';
let highlights = [];
let currentMatchIndex = -1;

const pageInfo = document.getElementById('page-info');
const searchDisplay = document.getElementById('search-display');
const resultsList = document.getElementById('search-results-list');
const sidebar = document.getElementById('metadata-sidebar');
const metadataContent = document.getElementById('metadata-content');

const hlColorInput = document.getElementById('hl-color');
const hlOpacityInput = document.getElementById('hl-opacity');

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
    enableTextSelection: false, // Avoid 'document.caretRangeFromPoint' error in Firefox
    enableVirtualScrolling: true,
    interactionMode: 'highlight', // Switch to 'highlight' since text selection is disabled
    bboxOrigin: 'bottom-left' // Standard PDF coordinate system
  });

  viewer.addEventListener('pageChanged', (e) => {
    pageInfo.textContent = `Page ${e.currentPage} / ${pdfDoc ? pdfDoc.numPages : 0}`;
  });

  viewer.addEventListener('highlightClick', (e) => {
    currentMatchIndex = highlights.findIndex(h => h.id === e.termId);
    updateActiveUI();
  });
}

async function loadPDF(arrayBuffer) {
  if (!viewer) await initViewer();
  // Clone the buffer to prevent detachment errors when passing to multiple consumers
  const bufferForViewer = arrayBuffer.slice(0);
  const bufferForPdfJs = arrayBuffer.slice(0);
  
  await viewer.loadPDF(bufferForViewer);
  pdfDoc = await pdfjsLib.getDocument({ data: bufferForPdfJs }).promise;
  pageInfo.textContent = `Page 1 / ${pdfDoc.numPages}`;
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

const performSearch = async () => {
  currentQuery = document.getElementById('search-input').value.trim();
  if (!currentQuery || !pdfDoc) {
    viewer.loadHighlights([]);
    highlights = [];
    resultsList.innerHTML = '';
    resultsList.style.display = 'none';
    searchDisplay.textContent = 'No word selected';
    sidebar.style.display = 'none';
    return;
  }

  highlights = [];
  resultsList.innerHTML = '';
  const query = currentQuery.toLowerCase();
  const hlColor = hlColorInput.value;
  const hlOpacity = hlOpacityInput.value / 100;

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const content = await page.getTextContent();
    
    content.items.forEach((item, itemIdx) => {
      const matchStart = item.str.toLowerCase().indexOf(query);
      if (matchStart !== -1) {
        const x1 = item.transform[4];
        const y1 = item.transform[5];
        const x2 = x1 + item.width;
        const y2 = y1 + item.height;

        const id = `match-${pageNum}-${itemIdx}`;
        const hl = {
          id,
          bboxes: [{ page: pageNum, x1, y1, x2, y2 }],
          style: {
            backgroundColor: hlColor,
            opacity: hlOpacity,
          },
          metadata: { ...item, pageNum }
        };
        highlights.push(hl);

        const li = document.createElement('li');
        li.innerHTML = `<span>Page ${pageNum}: <strong>${item.str}</strong></span>`;
        li.addEventListener('click', () => {
          currentMatchIndex = highlights.indexOf(hl);
          updateActiveUI(true);
        });
        resultsList.appendChild(li);
      }
    });
  }

  viewer.loadHighlights(highlights);
  resultsList.style.display = highlights.length > 0 ? 'block' : 'none';
  currentMatchIndex = highlights.length > 0 ? 0 : -1;
  updateActiveUI();
};

function updateActiveUI(scrollToHighlight = false) {
  const listItems = resultsList.querySelectorAll('li');
  listItems.forEach(li => li.classList.remove('active'));

  if (currentMatchIndex >= 0 && currentMatchIndex < highlights.length) {
    const activeHl = highlights[currentMatchIndex];
    if (listItems[currentMatchIndex]) {
      listItems[currentMatchIndex].classList.add('active');
      listItems[currentMatchIndex].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    searchDisplay.textContent = `Match ${currentMatchIndex + 1} of ${highlights.length} for "${currentQuery}"`;
    sidebar.style.display = 'block';
    
    const meta = activeHl.metadata;
    metadataContent.innerHTML = `
      <div class="meta-section">
        <div class="meta-section-title">Text Content</div>
        <div class="meta-row"><span class="meta-key">String</span><span class="meta-val" style="color:#fff; font-weight:bold;">${meta.str}</span></div>
        <div class="meta-row"><span class="meta-key">Page</span><span class="meta-val">${meta.pageNum}</span></div>
      </div>
      <div class="meta-section">
        <div class="meta-section-title">Font & Geometry</div>
        <div class="meta-row"><span class="meta-key">Font Name</span><span class="meta-val">${meta.fontName}</span></div>
        <div class="meta-row"><span class="meta-key">Dimensions</span><span class="meta-val">${meta.width.toFixed(2)} x ${meta.height.toFixed(2)}</span></div>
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
document.getElementById('search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') performSearch();
});

[hlColorInput, hlOpacityInput].forEach(input => {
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
