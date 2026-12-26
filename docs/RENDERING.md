# Rendering implementation report

Pipeline: scene → linear HDR half-float target (MSAA on High/Ultra) → half-resolution volumetrics → bloom mip chain →
composite (heat haze, SSAO, aerial fog, bloom, ACES, sRGB). Tone mapping and colour conversion happen exactly once,
in the composite (`src/rendering/post.ts`).

| # | Technique | Implementation and where to see it | Exact / approximation | Low | Medium | High | Ultra |
|---|---|---|---|---|---|---|---|
| 1 | Procedural noise | Value/fBm noise for dune shape, canyon strata, textures, terrain tint, anti-tiling blend, dust swirl, clouds (`track.ts`, `textures.ts`) | Direct | ✓ | ✓ | ✓ | ✓ |
| 2 | Normal mapping | Generated maps for sand, rock, rubber, paint, carbon, water. Terrain perturbs world normals directly (top/side projection) | Direct; terrain tangent frame is approximated | ✓ | ✓ | ✓ | ✓ |
| 3 | Roughness maps | Per-material maps; wet sand drops to 0.2; car paint dulls with dust and sharpens when wet | Direct | ✓ | ✓ | ✓ | ✓ |
| 4 | Ambient occlusion | Vertex AO baked from the heightfield, AO maps, contact shadow under each car, 10-sample SSAO | Baked + screen-space | baked, maps, contact | same | same | + SSAO |
| 5 | Soft directional shadows | PCF-soft map in a 110 m camera-relative region, texel snapped. Tall terrain, major car parts and scenery cast | Single region, no cascades | off (contact only) | 1024 | 2048 | 4096 |
| 6 | Subsurface scattering | View/sun back-light term on palm fronds, shrubs and flags (`shared.ts`) | Approximation | ✓ | ✓ | ✓ | ✓ |
| 7 | Planar reflections | Mirrored camera with oblique clip plane for the oasis; only when near and on screen; no recursion | Direct | sky-colour fallback | 256 px | 512 px | 1024 px |
| 8 | Water caustics | Animated procedural pattern on the submerged terrain, faded by depth | Approximation | ✓ | ✓ | ✓ | ✓ |
| 9 | Fresnel rim | Sky-tinted rim on paint; Schlick-style Fresnel on water | Direct, on top of PBR | ✓ | ✓ | ✓ | ✓ |
| 10 | Volumetric fog | Half-res raymarch with height fog, noise dust (Dust Valley, canyon) and sun shadow-map sampling. Shafts are subtle | Raymarch on High/Ultra; analytic depth/height fog below | analytic | analytic | 14 steps | 26 steps |
| 11 | Emissive bloom | Threshold above sunlit sand: nitro flames, lamps, start lights | Direct | off | ✓ | ✓ | ✓ |
| 12 | ACES filmic | Fitted ACES in the composite, exposure adapts by sector | Direct | ✓ | ✓ | ✓ | ✓ |

Also: heat haze (distant and behind the exhaust; Medium+), speed streaks while boosting (off with reduced motion),
surface-coloured wheel dust, spray and ripples, tyre marks (fixed ring of 3200 quads), sparks and landing dust.
Particle budget: 350 / 800 / 1400 / 2200.

## Cost

Measured in headless Chromium with **software** WebGL (SwiftShader) at 1280×720, race start area:

| Tier | Draw calls | Triangles | Median software frame |
|---|---|---|---|
| Low | ~355 | ~0.65 M | ~1.8 s |
| Medium | ~450 | ~0.85 M | ~3.5 s |
| High | ~445 | ~0.72 M | ~6.1 s |
| Ultra | ~450 | ~0.72 M | ~6.1 s |

These frame times show only the relative cost of the tiers on a CPU rasteriser. They say **nothing** about speed on a GPU.
Counts vary with the camera: up to about 950 calls and 1.7 M triangles at the oasis, where the reflection pass runs.
Per-technique GPU cost was not measured.
