#pragma once

#include "gfx.h"
#include "kernel.h"

// Minimal SVG renderer for the icon set: fills <path>, <circle>, <rect> and
// <polygon> shapes from a 24x24 design grid into any box, with 2x2 subsample
// coverage for smooth edges.
void svg_draw(Surface *s, Rect box, const char *src);

// Cached icon surface for an application id, so per-frame drawing is a blit.
Surface *icon_for_app(int app, i32 size);

// Window caption glyph: 0 minimise, 1 maximise, 2 close (Material artwork).
Surface *caption_glyph(int kind, i32 size);
