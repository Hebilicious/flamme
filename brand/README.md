# Flamme Brand & Artwork

Visual identity assets and the hybrid multi-plane + WebGPU/WebGL2 `LivingPlate` moving hero for Flamme.

## Palette

| Role                | Hex                   | Usage                                                                     |
| ------------------- | --------------------- | ------------------------------------------------------------------------- |
| Deep space obsidian | `#0a0b10`             | Favicon tile, dark hero backdrop, wordmark stroke definition              |
| Carbon slate        | `#161922`             | Mark bevel outlines, dark architectural contrast                          |
| Champagne titanium  | `#d6b68a`             | Orbital containment ring, sculptural arches, metallic highlights          |
| Photosphere core    | `#fff7d6`             | Incandescent solar center and wordmark zenith stop                        |
| Solar gold          | `#ffb300`             | Primary solar radiance, orbital floor conduits, crescent body             |
| Corona amber        | `#ea580c`             | Deep solar prominence warmth and flame-edge gradient stop                 |
| Dichroic prism      | `#a78bfa` / `#67e8f9` | Restrained iridescent crystal highlights on `mark.svg` and `wordmark.svg` |

## Assets

- **README banner:** [`docs/assets/flamme-banner.jpg`](../docs/assets/flamme-banner.jpg) (`1600×600`, `8:3` progressive JPEG with embedded custom `FLAMME` wordmark)
- **Wordmark, hallmark & favicons:** [`wordmark.svg`](wordmark.svg) (`600×120`, 6-letter pure-path `FLAMME` display wordmark with zero `<text>` dependency), [`mark.svg`](mark.svg) (`64×64`, solar orb, split orbital ring, and dichroic crescent crown), and optical-size favicons engineered for `<= 32px`: [`favicon.svg`](favicon.svg) (`32×32` on rounded `#0a0b10` tile), [`favicon.ico`](favicon.ico) (`16`/`32`/`48`), [`favicon-32.png`](favicon-32.png), [`favicon-16.png`](favicon-16.png), [`apple-touch-icon.png`](apple-touch-icon.png) (`180×180`)
- **Hybrid moving hero (`LivingPlate` + native RGBA multi-plane parallax):** responsive AVIF/WebP plates, lossless RGB `data.webp` (`R` = depth, `G` = matte, `B` = cut mask), and bleed-protected transparent RGBA layers (`z-mid.webp`, `z-near.webp`) under [`hero/assets/`](hero/assets/), paired with the WebGPU-first / WebGL2-fallback runtime in [`hero/src/`](hero/src/) and standalone preview in [`hero/preview.html`](hero/preview.html)

## Hybrid LivingPlate hero

`mountPlate` combines native multi-plane 2.5D parallax (`z-scene` + native transparent RGBA `z-mid` solar crown + `z-near` foreground portal arches) with hardware-GPU shading (4-step depth parallax with clean-plate disocclusion, rotating solar corona flare, upper-left eclipse diamond-ring shimmer, dichroic crystal prism cascade, obsidian floor orbital-conduit pulse, depth-normal titanium speculars, and rising solar motes).

- Frames the still `<picture>` immediately with zero GPU requirement.
- Disables motion and skips GPU downloads entirely under `prefers-reduced-motion: reduce` (or `?reducedMotion=1`).
- Probes hardware WebGPU / WebGL2 before fetching GPU textures, pauses off-screen via `IntersectionObserver` and `visibilitychange`, and adapts resolution scale to preserve frame budget.

Preview locally from the repository root:

```sh
python3 -m http.server 8787
# Open http://127.0.0.1:8787/brand/hero/preview.html
```

Rebuild the preview bundle after editing [`hero/src/`](hero/src/):

```sh
bun build brand/hero/src/preview-entry.ts --outfile brand/hero/preview.js --target browser --minify
```

Regenerate depth/matte/cut maps and packed AVIF/WebP + RGBA layers from `<workdir>` (`key-art-wide.png`, `plate-wide@2x.png`, `clean-plate-wide.png`, `z-mid.png`, `z-near.png`):

```sh
uv run --script brand/art/derive.py <workdir>/key-art-wide.png <workdir> --upscale
nu brand/art/pack.nu <workdir> brand/hero/assets
```
