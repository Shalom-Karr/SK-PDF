# Visual PDF Editor

Merge, reorder, mark up and sign PDFs and pictures in the browser. Files stay on your device.

**[Open the editor: pdf.shalomkarr.com](https://pdf.shalomkarr.com/)**

![The editor with a five-page sample open, its pages laid out on a green cutting mat](docs/editor.png)

## What it does

- Opens any number of PDFs and pictures (JPG, PNG, WebP and whatever else the browser can read), including PDFs with a password you know.
- Pages: drag to reorder, one or many at once; rotate, duplicate, delete, cut in half, insert a blank page, sort, select by number (`1-3, 5`).
- On a page: text, highlight, freehand drawing, a drawn signature, pictures, stamps, crop, and brightness and contrast for picture pages. Anything added can be moved, resized, turned, or copied to every page.
- Page numbers, title and author, and a password (AES-256) for the saved file.
- Saves one PDF, only the selected pages, or many PDFs in a ZIP file.
- Undo and redo for every change to pages. Open work is kept in the browser until you choose "Start over"; this can be switched off.
- Works offline after the first visit, in light and dark colors, with the mouse, touch or the keyboard (press `?` for the list).

## Limits

- It adds to a page. It does not change words already in the PDF.
- Highlighting, cropping and covering do not remove what is underneath. This is not a redaction tool.
- A signature is a drawing of your signature, not a certified digital signature.
- Form boxes become plain page content. Bookmarks, attachments and existing digital signatures are not carried over.
- Text in scripts outside the fonts built into PDF readers (Hebrew, Arabic, emoji and so on) is saved as a sharp picture, so it cannot be searched.
- File size is limited by the browser's memory.

## Run it on your computer

It is plain HTML, CSS and JavaScript with no build step.

```sh
python tests/serve.py 8080
```

Then open `http://127.0.0.1:8080/`. The script sends the same security headers as the live site.

## Tests

```sh
pip install playwright pymupdf pypdf pillow
playwright install chromium
python tests/test_app.py
```

The tests use the editor in a real browser, save files, and read them back with two other PDF libraries to check pages, order, rotation, position and text. How the code is laid out is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Libraries

PDF.js, pdf-lib (Cantoo edition), SortableJS and the Overpass typeface are stored in `site/vendor/`. Their licenses are on the [licenses page](https://pdf.shalomkarr.com/licenses.html).

Made by [Shalom Karr](https://shalomkarr.com).
