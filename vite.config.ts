import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

// `base` is the path the app is served from, and it is baked into every asset
// URL in index.html at build time. Get it wrong and the HTML loads while the
// JavaScript 404s — a blank white page with nothing on screen to explain it.
//
// So the default is "/", which is correct for `bun run dev`, `bun run preview`,
// opening dist/ on any static host, and a user/organisation Pages site. It must
// NOT default to a guessed repository name: that breaks every one of those.
//
// GitHub Pages project sites are the one case that needs a subpath, and the
// deploy workflow passes it explicitly as BASE_PATH=/<repo>/ — derived from the
// repository itself, so it cannot drift out of step.
const base = process.env.BASE_PATH ?? "/";

export default defineConfig({
  base,
  plugins: [solid()],
  server: {
    // Development happens inside the dev container, and Vite's default binding
    // is the *container's* loopback — which nothing outside it can reach. The
    // host browser just waits, and VS Code cannot auto-forward what it cannot
    // see. `host: true` binds 0.0.0.0 so the published/forwarded port works.
    host: true,
    port: 5173,
    // Without this Vite silently moves to the next free port when 5173 is
    // taken, and the forwarded port then points at nothing. Fail loudly.
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
  },
  build: {
    target: "es2022",
    // Pages has no server-side rewrite, so the deploy copies index.html to
    // 404.html and the router picks the route back up from the URL.
    outDir: "dist",
  },
});
