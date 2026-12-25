# spectral-drift

> A generative‑art piece that renders the interference pattern of many drifting wave sources.

**Stack:** static HTML + p5.js · **Build step:** none · **Backend:** none

Loosely part of the [lucafchala.com ecosystem](https://github.com/lucafchala/lucafchala.com#the-ecosystem); it has its **own** look, not the shared design system.

---

## What it is

**One sentence:** `spectral-drift` is a static, single‑page p5.js sketch that visualizes wave interference distorted by an evolving turbulence field.

**In a paragraph:** Multiple wave emitters radiate outward; where their fronts align, warm peaks bloom, where they cancel, cool troughs pool, and a slowly‑evolving Perlin‑noise field makes the whole geometry "breathe." A seed fixes the emitter positions, so every seed is a different landscape; sliders control the physics (number of sources, frequency, speed, turbulence, resolution) and you can export a PNG.

---

## Architecture

```
index.html  ──loads──►  app.js  +  p5.js (CDN, fixed hash)  → renders the interference canvas
```

- **`index.html`**: the page, its styles and the controls in a sidebar.
- **`app.js`**: the p5.js sketch and everything the controls do. No script and no `onclick` in the HTML: the CSP (`_headers`) would silently block it.
- **The page waits for no other site.** Both scripts are `defer`, so the page shows before p5.js (1 MB) arrives: on a simulated slow phone, first paint went from 1.6 s to 0.5 s (24 Dec 2026). A control moved before p5.js arrives keeps its value, and the first drawing already uses it.

> **Deployment note:** there is no `wrangler.toml` and no `package.json`. It is a pure static site: deploy `index.html`, `app.js`, `404.html`, `_headers`, `favicon.svg` and `fonts/` to any static host (e.g. Cloudflare Pages).

---

## How to use

### The art

Open `index.html`. Use the sidebar to explore (defaults in parentheses):

| Control | Range | Default | Effect |
|---|---|---|---|
| Seed | integer | `12345` | Fixes emitter positions — every seed is a different geometry |
| Sources | 2–9 | `5` | Number of wave emitters (2–3 = clean bilateral; 8–9 = dense, crystalline) |
| Frequency | 0.005–0.04 | `0.015` | Spatial frequency of the fringes |
| Speed | 0.1–3.0 | `1.0` | Propagation speed (use Pause to freeze the field) |
| Turbulence | 0–4.0 | `1.2` | Phase distortion (0 = perfect fringes; 3+ = atmospheric chaos) |
| Turbulence scale | 0.001–0.012 | `0.003` | Spatial scale of the noise field |
| Resolution | 2–10 px | `4` | Cell size (2 = sharp/slow; 8–10 = intentional pixelation) |

Plus a color picker, pause/resume, and **export PNG**. Changes made while paused show at once. The art stays in view while the controls scroll, and it starts paused when the system asks for reduced motion.

### The chat that used to be here

Until December 2026 the page also hid a peer‑to‑peer chat (`_w.js`, over Gun.js). The public relays it depended on went offline for good, so two devices could no longer meet, and it was removed. Old links to it (`#k=…`) just open the art. The code is in the Git history.

---

## Prerequisites

- A modern browser.
- (Optional) a static server for local preview — `python3 -m http.server`, `npx serve`, or Live Server.
- Network access to cdnjs, for p5.js. It is pinned to a version with `integrity`: to update it, change the address and the hash together, and the same address in `_headers`.

There are **no environment variables, secrets, accounts, or bindings.**

## Install & deploy

```bash
git clone https://github.com/lucafchala/spectral-drift.git
cd spectral-drift
python3 -m http.server 8000        # open http://localhost:8000

# deploy: copy index.html, app.js, 404.html, _headers, favicon.svg and fonts/ to any static host (e.g. Cloudflare Pages)

node --test tests/*.test.mjs       # no script in the HTML, nothing holding the page, every control wired (also in CI)
```

---

## File structure

```
.
├── index.html   # The page: markup, styles, sidebar controls
├── app.js       # The p5.js sketch and what the controls do
├── 404.html     # Wrong address. Without it, Cloudflare Pages answers any address with the art and a 200
├── _headers     # CSP and other security headers (Cloudflare Pages): a new script address has to be added here too
├── tests/       # node:test, no dependencies
├── favicon.svg
├── fonts/       # Lora and Poppins (OFL) + fontes.css
└── README.md     # This file
```

---

## Design

`spectral-drift` does **not** use the [shared ecosystem design system](https://github.com/lucafchala/lucafchala.com#design-system). It has its own light UI:

- **Fonts:** *Lora* (title) + *Poppins* (UI), served from `fonts/` (OFL); *Courier New* for numeric readouts.
- **Palette (CSS variables named `--anthropic-*` in source):** off‑white surface `#faf9f5` / near‑black `#141413`, warm peak `#d97757`, cool trough `#6a9bcc`, with an `#0d0c0b` default canvas background. Sidebar uses translucent white + backdrop blur.

The warm‑peak / cool‑trough colors double as the art's default peak/trough mapping.

---

## Technical decisions

- **Everything client‑side.** The art needs no server.
- **Seed‑driven art.** Fixing emitter positions from a seed makes every render reproducible and shareable by a single number.

## Status

**Working as a static page.** No deploy config is committed: host the static files anywhere.

## Aviso de lançamento de álbum (fotos)

O `index.html` pede `https://fotos.lucafchala.com/destaque.js` com um `<link rel="preload">`, e o `app.js` põe o script na página quando ele chega. O script já vem com os dados do álbum, não faz outro pedido e **só desenha algo quando o fotos lança um álbum com "Destaque máximo no site"** marcado: uma faixa azul no topo, "TURMA 2026 · COLÉGIO SANTA CRUZ **Entre Nós** · o álbum está no ar · Ver o álbum →". Em 21/12/2026 o destaque está ligado, com o Entre Nós; quando for desligado no painel do fotos, nada aparece.

- A faixa vive num shadow root fechado, então o CSS desta página não a afeta e ela não afeta a página. É montada sem `innerHTML` e sem cookie.
- O × esconde a faixa por 3 dias naquele aparelho (`localStorage`).
- **Não pode virar um `<script>` no HTML.** O p5.js só começa no `load` da janela, e um `<script>` segura o `load` até responder: com o fotos demorando 6 s, a arte também demorava 6 s. O `preload` não segura nada. Com o fotos lento ou fora do ar, a arte aparece igual.
- A faixa entra logo depois do primeiro desenho e empurra o resto 44 px para baixo (CLS 0,06; o limite do Google é 0,1).
- A CSP do site (`_headers`) libera `https://fotos.lucafchala.com` em `script-src` por causa deste aviso.
- Para tirar: apague a linha do `preload` no `index.html` e o último bloco do `app.js`.
- O quadro de todos os sites (quais usam este script e quais usam a versão posta pelo servidor) está no `docs/ALBUM.md` do fotos, "Aviso nos outros sites".
