# ACAgent website

The product website for ACAgent, served at <https://acagent.axtn.net>. Simplified Chinese lives at `/`, English at `/en/`.

It is a static site with no dependencies: `build.mjs` renders the content in `src/content/` through `src/render.mjs` into `dist/`.

```bash
cd website
npm run build          # writes dist/
npm run check          # builds, then tests content, metadata, links and the server
PORT=3000 npm start    # serves dist/
```

Node.js 22 or later is required. Set `SITE_URL` to build for another origin, and `PREVIEW=1` for a build that search engines must not index.

## Layout

| Path | Contents |
| --- | --- |
| `src/content/zh.mjs`, `en.mjs` | All copy. Both files must keep the same structure; `npm run check` enforces it. |
| `src/render.mjs` | HTML for every section, plus the icon helpers. |
| `src/styles.css`, `app.js`, `theme.js` | Styles and behaviour. Emitted with content-hashed names. |
| `src/icons/brand/` | Official brand marks from [Simple Icons](https://simpleicons.org) (CC0). |
| `src/icons/ui/` | Interface icons from [Lucide](https://lucide.dev) (ISC). |
| `public/` | Files copied as-is: Geist fonts (OFL), social images, favicon, `_headers`. |

`src/shots/` holds raw captures of the dashboard running on its mock backend; the browser and phone frames around them are drawn in CSS. To refresh them, run `VITE_MOCK=1 npx vite --port 5199` in `web/`, then `node scripts/capture-shots.mjs` here (needs `playwright-core`, Chrome and ImageMagick). The logo comes from `docs/assets/`.

## Editing

- Every claim on the site must be true of the code in this repository. Check the README and `docs/` before changing copy.
- Add an icon by copying its SVG from Simple Icons or Lucide into `src/icons/`; do not draw one.
- Commands shown in the deploy section must match `docs/DEPLOY.md`.

## Search and generative engines

Each page has a canonical URL, `hreflang` alternates, Open Graph and Twitter metadata, and JSON-LD for `Organization`, `WebSite`, `WebPage`, `SoftwareApplication`, `SoftwareSourceCode`, `HowTo` and `FAQPage`. The build also writes `sitemap.xml`, `robots.txt`, `llms.txt` and `llms-full.txt`; the last two are generated from the same content files, so they cannot drift from the pages.

## Deploying

Upload `dist/` to any static host. `public/_headers` sets security headers on hosts that read it (Cloudflare Pages, Netlify); `server.mjs` sets the same headers when you serve with Node. DNS for `acagent.axtn.net` is managed outside this repository.
