# Peekit

A modern image & illustration viewer.

Peekit is a desktop viewer for artists to browse their own work. You push the paintings along a timeline by hand: drag sideways and the artworks slide past, the ones you drag away sink behind a pane of frosted glass. Drag down and the camera pulls back to reveal the rest of the series.

> Peekit 是给画师自己看作品用的桌面插画浏览器。左右拖动沿时间轴浏览，被拖走的画作沉到磨砂玻璃后面；向下拖动拉远镜头，同系列的作品从上下浮现。界面支持简体中文、繁体中文、英语、日语、阿拉伯语、法语、俄语、西班牙语、德语、意大利语、韩语、葡萄牙语 12 种语言。

## Features

- Timeline browsing: 1:1 drag with spring physics, inertia snapping and rubber-banding at both ends. Up to three paintings sit in front of the glass; the rest sink behind it while the glass tiles part around them and close again when you stop.
- Series view: drag down (or press ↓) to zoom out and see every work in the same series.
- Enlarge and fullscreen: drag up or scroll up to enlarge a painting; keep going (or double-click / F11) for fullscreen on a dark background, where the mouse wheel zooms around the cursor and you can drag to pan.
- Mood boards: hold the painting in the middle and it lifts off the stage. The glass tiles spread out and new ones rise until they fill the window; drop the painting on a board to add it, on an empty tile to start a new board, or on the two tiles in the middle to name a new board or pick an existing one. On the board, a photo dragged near another snaps to its edge with one side lined up, and photos that touch form a cluster with its own outline, glow and shadow colour. Drag edges to resize, scroll over a photo to enlarge it in place, double-click for fullscreen, and right-click to pack a selection, a cluster or the whole board into tight rows, or to merge photos from several clusters into one. Drag the series tag on the info card to add a whole series at once; in the series view, drag or scroll down once more to jump to the board the current painting is in.
- Mood board annotations: sticky notes, arrows, lines and a pen that stay where you draw them, an eraser that only erases where it passes, four brush sizes, undo / redo (Ctrl+Z / Ctrl+Y), and colour swatches picked from a photo.
- Ratings and filters: give works one to five stars (keys 1–5) and filter by rating or by colour (11 colour families or any colour you pick). Rest the pointer on the timeline to see a strip of every work's main colour.
- Artist self-checks: flip (H), grayscale (G) and blur (B), in the normal view, when enlarged and in fullscreen.
- Creation calendar: a page for each year with a heatmap of the days you drew, works per month, the colours of the year and your longest streak. Export it as an image.
- Before / after: pair a work with another one (a redraw, say) and compare them side by side, with a split line or as an overlay, with zoom kept in sync.
- Reference window: open a painting or a mood board in a small always-on-top window over your drawing app, with adjustable opacity, flip and grayscale.
- Export: all works, the filtered ones or any series as a long image, a grid, a collage or a PDF portfolio; a mood board as it looks on the canvas.
- Command palette: Ctrl+K searches works, collections, mood boards and actions.
- Colour management: thumbnails follow the ICC profile embedded in the image.
- AI search (optional add-on, Windows, about 430 MB): describe a scene in your own words, in any of the interface languages, or find works similar to one, on the stage or from a mood board. Results can filter the timeline. The model (SigLIP 2) runs on your computer and your works are never uploaded; download or delete the module in Preferences.
- Your own library: import image files or whole folders (menu or drag & drop). Folders are remembered and rescanned on launch or with View → Refresh (F5). Supports PNG, JPG, WebP, GIF (animated), BMP, TIFF, SVG and camera RAW (DNG, CR2, CR3, NEF, ARW, RAF, ORF, RW2, PEF and more, shown from the embedded preview; a RAW + JPG pair with the same name counts as one work).
- Collections: keep separate preview collections and switch between them; create, rename, duplicate and delete them from the menu. Ctrl- or Shift-click to select several collections or mood boards, then right-click to merge, duplicate or delete them.
- Dates from metadata: EXIF, then XMP, then the file's modified time. Works are ordered from oldest to newest.
- Series and titles: rename series, move works between series, create new ones; give any work a custom title while keeping the original file name. Works imported from a folder are grouped into a series named after that folder.
- Cards follow the artwork's aspect ratio, so portrait, square and landscape pieces carry the same visual weight.
- Fast: native TypeScript and plain DOM + CSS transforms, one `requestAnimationFrame` loop that stops when everything is at rest. 1600 px WebP thumbnails are generated and cached by the Rust side.
- Keyboard, mouse and trackpad: ← → to switch; ↑ ↓ to move between series, single, enlarged and fullscreen views; Esc to go back; F11 for fullscreen; F5 to refresh. Each mouse-wheel notch moves one level; two-finger swipes work on a trackpad.
- 12 interface languages: Simplified Chinese, Traditional Chinese, English, Japanese, Arabic, French, Russian, Spanish, German, Italian, Korean and Portuguese, following the system language by default.
- Light, dark or system appearance.
- Preferences: make the mouse wheel switch paintings instead of zooming, choose whether it can enter / leave fullscreen, and reduce transparency (follows the system by default).
- Automatic updates: on startup Peekit asks GitHub whether a new release is out and puts a dot on the ☰ menu. One click downloads the signed installer, and Peekit reopens on the new version. Checking can be turned off in Preferences; nothing is downloaded until you choose to update.
- Respects the system's *reduce motion* setting.

## Tech stack

- [Tauri 2](https://tauri.app/) (Rust) + [Vite](https://vite.dev/) + native TypeScript, with no UI framework and no 3D engine
- Rust: `image` + `webp` for thumbnails, `kamadak-exif` for dates, `tauri-plugin-store` for saving, `tauri-plugin-dialog` for file pickers, `tauri-plugin-updater` for signed updates

## Development

Prerequisites:

- Node.js 18+
- Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform (on Windows: Microsoft C++ Build Tools and WebView2)

```bash
npm install
npm run tauri dev        # run the app with hot reload
npm test                 # front-end unit tests (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
npm run tauri build      # release build + installers (MSI / NSIS on Windows)
```

`npm run dev` alone serves the UI in a browser with built-in sample data, which is handy for layout work (importing only works in the desktop app).

Performance check: start the app with `PEEKIT_PERF=1` set and it will drive itself through drags, flings and zooms for about a minute, print frame-time statistics to the terminal, then close. `PEEKIT_PERF=board` does the same for mood boards with 200, 1,000 and 2,500 photos. Neither touches your saved library.

### Releases

Updates are signed with a private key that is not in this repository (by default `~/.tauri/peekit-updater.key`; the matching public key is in `src-tauri/tauri.conf.json`). If the key is lost, installed copies can no longer be updated, so keep a backup.

```bash
npm run release          # signed build + src-tauri/target/release/bundle/latest.json
```

Upload the NSIS installer, the MSI and `latest.json` to a GitHub release and mark it as the latest; the app reads `releases/latest/download/latest.json`. Upload the same `latest.json` to the `beta` release as well (`gh release upload beta latest.json --clobber`) so that installed betas are offered it: a beta build (a version like `0.2.0-beta.2`) checks `releases/download/beta/latest.json` first. `npm run tauri build` still works without the key, but those installers carry no update signature.

Before publishing, start an older build with `PEEKIT_UPDATE_PROBE=download` set: it checks, downloads and verifies the update, prints each step to the terminal and does not install (`check` only checks, `install` installs).

## Project layout

```
src/                 front end (TypeScript)
  engine/            pure functions: springs, gestures, layout mapping, glass avoidance
  view/              DOM views, each node created once and reused
  data/              library model, saving, import, thumbnail queue
  locales/           interface translations (Chinese and English live in i18n.ts)
  app.ts, controller.ts, i18n.ts, tokens.ts
src-tauri/src/       Rust: folder scanning, dates, thumbnails, RAW previews
scripts/release.mjs  signed release build
ARCHITECTURE.md      how the code is organized, how a frame is drawn, storage, releases (Chinese)
HANDOFF.md           design spec: layout, tokens, motion, algorithms (Chinese)
```

Your library is stored in `library.json` in the app data directory (`app.peekit`); thumbnails are cached in the app cache directory.

## License

[GPL-3.0](LICENSE)
