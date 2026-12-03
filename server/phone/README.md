# Phone source layout

The relay assembles the HTML template with ordered CSS and JS fragments at startup. The result is still one self-contained HTML response, preserving existing offline service workers, inline script behavior and app updates. Run the relay (not the bare HTML file) to preview it.

- `public/index.html`: markup and assembly markers.
- `phone/css/`: cascade layers in their existing order.
- `phone/js/`: feature-oriented fragments, sharing the original lexical scope.
- `phone-shell.js`: explicit fragment order and complete shell version fingerprint.

Keep fragment order unless intentionally refactoring dependencies. Some CSS layers contain overrides across features; avoid moving rules without layout regression tests. No build tool, new dependency, external assets required to render, or PC change is needed. The extension OTA payload is still separate under `public/ota/`.
