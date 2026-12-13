# Browser dependencies

These files ship with the static app for offline use. The corresponding licenses are included in this directory.

| npm package | Upstream file | Local file |
| --- | --- | --- |
| fflate@0.8.2 | esm/browser.js | fflate.js |
| pdfjs-dist@4.10.38 | legacy/build/pdf.min.mjs | pdf.js |
| pdfjs-dist@4.10.38 | legacy/build/pdf.worker.min.mjs | pdf.worker.js |
| pdf-lib@1.17.1 | dist/pdf-lib.esm.min.js | pdf-lib.js |

Copy the runtime files without modifications from the specified packages. Keep both PDF.js files at the same version. Bump the service worker cache name and run the book round-trip tests when updating.
