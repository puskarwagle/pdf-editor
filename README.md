# PDF Metadata Editor & Viewer

A high-performance, vanilla JavaScript web application for viewing PDFs and extracting deep technical metadata from text items. Built with [PDF.js](https://mozilla.github.io/pdf.js/) and [fontkit](https://github.com/foliojs/fontkit), this tool provides a unique "Invisible Text" debugging layer, allowing users to inspect font properties, glyph metrics, color spaces, and transformation matrices.

## Features

- **Advanced Search & Highlighting**: Search for text across the document with real-time highlighting.
- **Precise Glyph Measurement**: Integrated `fontkit` to parse embedded PDF fonts and calculate exact per-character advance widths and bounding boxes.
- **Deep Metadata Extraction**: Inspect individual text items to see:
  - Font Name & Size
  - Fill & Stroke Colors (RGB, Gray, and CMYK support)
  - Relative Luminance
  - Text Rendering Modes (Fill, Stroke, Invisible, etc.)
  - Full 6-element Transformation & Text Matrices
  - Character Breakdown: Per-character table showing Glyph IDs, Advance Widths, Bbox, and X-Offsets.
- **Grid-Based Color Sampling**: Sophisticated 5x3 grid sampling that ignores background (near-white) pixels to find the true mode color of text on the canvas.
- **Interactive UI**: Dark-themed side panel that "pushes" the layout, scrollable search results, and advanced controls for highlight color, opacity, and "Precise Mode" toggling.
- **Session Persistence**: Uses IndexedDB to automatically reload the last opened PDF upon browser restart.

## Project Structure

- `public/index.html`: Optimized horizontal flex layout with toolbar, search result list, PDF viewport, and rich metadata sidebar.
- `public/main.js`: Core engine managing PDF.js lifecycle, font parsing, graphics state tracking, and UI reactivity.
- `public/pdf.worker.min.js`: The PDF.js worker used for background processing.
- `package.json`: Project configuration including `fontkit` and `pdfjs-dist` dependencies.

---

## Technical Deep Dive: `main.js`

The `main.js` file manages the synchronization between the PDF graphics state, embedded font data, and the interactive DOM layer.

### Core Functions

#### `initDB()`, `saveFileToDB()`, `loadFileFromDB()`
Manages **IndexedDB** for persistent storage. Stores the PDF `ArrayBuffer` in a database named `pdfjsEditorDB` to bypass `localStorage` size limits.

#### `getCharOffsets(font, str, fontSize)`
Uses a parsed `fontkit` font object to calculate the cumulative x-offsets for every character in a string. It handles surrogate pairs and scales glyph `advanceWidth` to page units using `fontSize / font.unitsPerEm`.

#### `renderPage(pageNum)`
The primary rendering loop. It performs:
1. **Canvas Drawing**: Renders the visual layer of the PDF.
2. **Font Extraction**: Intercepts `setFont` operators, retrieves raw font bytes from `page.commonObjs`, and instantiates `fontkit` objects for the `fontCache`.
3. **Graphics State Tracking**: Iterates the `operatorList` to track fills, strokes, rendering modes, and matrices to associate them with specific text items.

#### `highlight(content, viewport)`
Generates the interactive highlight layer.
1. **Precise Mode**: If enabled, it uses `getCharOffsets` to highlight only the exact characters of a match within a text item rather than the full item bounding box.
2. **Grid Color Sampling**: Samples a 15-point (5x3) grid. It filters out pixels where `R+G+B > 600` (background) and finds the mode color among the rest, falling back to the darkest pixel if all are background.
3. **Result List**: Populates the `#search-results-list` UI with clickable match summaries.

#### `updateActiveHighlight()`
Triggered when a highlight or list item is clicked.
1. **Rich UI Rendering**: Populates the sidebar with formatted metadata, labeled matrix components, and visual color swatches.
2. **Character Breakdown**: Generates a dynamic `<table>` showing Glyph IDs, scaled Bbox (`xMin`, `xMax`), and cumulative offsets for every character in the selected string.
3. **Data Sync**: Updates the `dataset.meta` of the element to include the character breakdown for export.

#### `performSearch()`
Synchronizes search input with the rendering pipeline, triggering a re-render to apply new highlights and results based on user preferences (color, opacity, precision).

---

## UI Components

### Metadata Sidebar
- **Text Content**: Bold display of the matched string.
- **Font & Typography**: Technical font details and spacing.
- **Geometry**: Dimensional data and explicitly labeled Transform Matrices (`scaleX`, `skewX`, `skewY`, `scaleY`, `translateX`, `translateY`).
- **Colors**: Visual swatches for Fill, Stroke, and Sampled colors.
- **Character Breakdown**: Detailed table of glyph-level metrics.

### Toolbar Controls
- **Color Picker**: Live update of highlight overlay color.
- **Opacity Slider**: 0–100% transparency control.
- **Precise Toggle**: Enable/Disable `fontkit` character-level highlighting.

---

## Getting Started

1. **Install Dependencies**:
   ```bash
   npm install
   ```

2. **Run Development Server**:
   ```bash
   npm run dev
   ```

3. **Usage**:
   - Upload a PDF.
   - Search for text.
   - Toggle **Precise Mode** to see the difference between bounding-box and glyph-level highlights.
   - Click a match to inspect its character breakdown and copy the full JSON metadata.

## License
ISC