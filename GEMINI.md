# Project Rules: ToriPeli
- Stack: Phaser 3 with Vite (`npm run dev` serves on `http://localhost:8080`, `npm run build` outputs to `dist/`).
- Target platform: Mobile and desktop browsers. Always use `pointerdown` / pointer events instead of keyboard-only controls.
- Assets: Place all static files in `public/assets/` and reference them with relative paths (`assets/file.png`), never leading slashes.
- Verification: Run `npm run build` before finishing any code task to ensure GitHub Pages deployment will succeed.