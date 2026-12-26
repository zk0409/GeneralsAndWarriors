# Original project artwork

The main-menu illustration at `public/art/keyart/menu-keyart.png` is an original
editable SVG illustration in `assets_src/art/menu-keyart.svg`. It was authored
for this project as native vector paths, gradients, and silhouettes. No model,
photograph, external image, protected character, font, or remote resource is
embedded or traced. `scripts/build-menu-illustration.py` rasterizes the SVG
locally with pinned `resvg-py` and Pillow versions. The source and output hashes
are recorded in `public/art/render-sources.json`.

The SVG icons in `public/art/icons/` are original vector illustrations created
for this project with the companion `scripts/build-original-ui-assets.py`
generator. Their gradients, enamel fills, and individual silhouettes were
authored locally; the generator does not load or trace outside art.

The original generated audio loops and sound effects in `public/audio/` are
synthesized locally from project-authored note events, additive harmonics, and
envelopes by `scripts/build-original-audio.py`. No source recording or sampled
audio is used.

The portraits in `public/art/portraits/` remain derived from the six high-detail
GLBs in `public/models/actors/` and are rendered by
`assets_src/blender/v6_render_art.py`. The six GLBs map to
VRM1_Constraint_Twist_Sample (hero variants), AvatarSample_C (troop variants),
and AvatarSample_A (ranger variants). A/C use the official VRoid sample-model
conditions; their VRM0 metadata does not contain the redistribution or
modification fields present in the VRM1 sample. Keep the attribution, source
records, original per-model permission settings, and applicable terms documented
in `public/models/actors/ATTRIBUTION.md`,
`public/models/actors/SOURCE_LICENSE_SETTINGS.json`, and
`assets_src/vrm_raw/LICENSE_SOURCES.md`. Those terms apply to the portraits and
do not apply to the original menu SVG. Exact portrait input hashes are recorded
in `public/art/render-sources.json`.

The locally authored overworld and equipment source records remain in
`public/art/render-sources.json` for audit history. They are not inputs to the
current menu illustration and have no separate asset license declared by the
project.
