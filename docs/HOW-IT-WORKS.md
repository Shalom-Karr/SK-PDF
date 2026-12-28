# How the editor works

| File | Job |
|---|---|
| `site/js/state.js` | Open pages, undo, reading files, talking to the worker, keeping work in IndexedDB |
| `site/js/grid.js` | The pages on the mat: thumbnails, selecting, dragging, keys |
| `site/js/editor.js` | One page: tools, handles, settings panel, signature |
| `site/js/sheet.js` | Draws one page on screen |
| `site/js/draw.js` | Geometry and drawing shared by the screen and the saved file |
| `site/js/worker.js` | Reads and writes PDFs with pdf-lib in a Web Worker |
| `site/js/zip.js` | Writes the ZIP file for a split |
| `site/js/app.js` | Start screen, menus, dialogs, saving |
| `site/sw.js` | Offline copy; the network is always tried first |

## Data

A page is `{ id, src, n, w, h, rot, crop, items, br, ct }`: page `n` of source `src`, its size in points as its file shows it, the extra rotation, and what was added. Pages are never changed in place, so an undo step is only a reference to the previous list.

Items and crops use points from the top left of the page before the user's rotation. `draw.js` converts between that and the page as shown; `matrix()` in `worker.js` converts it to PDF coordinates, including the file's own rotation, crop box and user unit.

## Saving

Pages of one source are copied in one call so that shared fonts and pictures stay shared. Cancel ends the worker; the next call starts a new one.

## Compared with the first version

This replaces fileeditor.netlify.app. Tested on December 28, 2026, that version:

- offered a password, but saved the file without any protection;
- changed brightness and contrast, and text shadow, on screen only, not in the saved file;
- had a crop button that only showed a frame;
- stopped with an error on Hebrew text and on WebP pictures;
- could not open PDFs with a password, and gave no reason.

Text shadow became a white background behind the text. Brightness and contrast now work, for picture pages. Print became "Open the result to print".
