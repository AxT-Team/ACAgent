# ACAgent product website

Standalone, bilingual, statically generated marketing site. The existing Go server and React dashboard are unchanged. Chinese is served at `/`; English at `/en/`. Brand assets and product screenshots come from this repository. Geist and a Noto Sans CJK SC subset are self-hosted under their included SIL Open Font Licenses. The CJK subset covers the current copy; when adding Chinese characters, regenerate the subset from the official Noto CJK font or use a complete CJK font.

## Develop and check

Node.js 22 or later; no npm dependencies or installation required.

```sh
cd website
npm run build
npm run check
npm start
# http://localhost:3000
```

Edit `src/content.mjs` for translations and FAQs, `src/style.css` for design tokens and layout, `build.mjs` for templates and metadata, and `src/app.js` for progressive enhancements. Rebuild after editing. Without JavaScript, both language pages, the initial product preview, all FAQ answers, deployment instructions, and outbound links remain available; product and command tabs require JavaScript.

## Deploy to acagent.axtn.net

Build **from the repository root** with `node website/build.mjs` and publish **`website/dist`** on any static host (Cloudflare Pages, Vercel, Netlify, Nginx). Do not use an SPA fallback: `/en/` has its own HTML and unknown routes must return `404.html` with HTTP 404.

- Canonical production origin defaults to `https://acagent.axtn.net`. Override with `SITE_URL=https://your-domain.example node website/build.mjs` when deploying under another permanent domain.
- For Cloudflare Pages: build command `node website/build.mjs`, output directory `website/dist`, Node version 22 or later. `website/dist/_headers` supplies basic security headers. Add `acagent.axtn.net` as a custom domain in the hosting provider and complete the DNS record the provider supplies. DNS is not configured by this repository.
- For Vercel: import the repository, set framework to Other, build command `node website/build.mjs`, output directory `website/dist`. Add the custom domain and complete its DNS setup. Configure equivalent security headers in the provider if `_headers` is not supported.
- For a container or VM: `npm run build` then `PORT=3000 npm start` inside `website/`. The built-in dependency-free HTTP server provides clean routes, correct MIME types, 404s, and security headers; terminate TLS with your hosting provider or reverse proxy.
- `PREVIEW=1 npm run build` prevents indexing of preview artifacts via robots.txt and HTML. Also start the Node server with `PREVIEW=1` for an `X-Robots-Tag` header. Rebuild without `PREVIEW` for production. Private authenticated previews cannot be indexed regardless.
- The preview hosting service does not attach the target custom domain or make the page publicly indexable. Production SEO requires public HTTPS hosting at the canonical domain.

## SEO and generative-engine discoverability

Both pages ship full HTML rather than a client-only application. Each has a unique title, description, canonical URL, reciprocal `hreflang`, Open Graph/Twitter metadata, and a 1200×630 social preview. Structured data describes the organization, website, software, and visible FAQ answers. `sitemap.xml`, `robots.txt`, `llms.txt`, and `llms-full.txt` are generated from the same content source. There are no invented reviews, performance benchmarks, customer logos, ratings, or pricing.

GEO content states product facts, source links, platform caveats, plugin execution boundaries, and the distinction between example screenshots and live telemetry. These files improve machine readability; they do not guarantee search ranking, AI citation, or indexing. Once the custom domain is public, verify the property and submit `/sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## Source accuracy

Product claims follow the root README, `docs/SECURITY.md`, `docs/PLUGINS.md`, and the official `AxT-Team/acagent-plugins-store` registry. The memory figure is explicitly a design target, not a measured guarantee. Trusted plugin processes have agent service permissions; only plugin pages run in the UI sandbox. Screenshots show example data. GitHub source/download links may require access while the repositories are private. The documentation link uses the supplied `https://docs.axtn.net/acagent` URL; availability is managed by its owner.

## Accessibility and privacy

Semantic headings and landmarks, skip navigation, descriptive image alternatives, visible focus, manual keyboard-activated ARIA tabs, native FAQ disclosures, mobile navigation with Escape support, copy feedback, and reduced-motion support. All fonts and images are local. No analytics, cookies, third-party scripts, or service worker are installed by this site.
