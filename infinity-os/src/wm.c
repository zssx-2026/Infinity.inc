#include "wm.h"
#include "svg.h"
#include "kernel.h"
#include "sys.h"

static Window *g_windows;
static Window *g_focus;
static Surface *g_screen;
static int g_next_id = 1;

i32 wm_mouse_x, wm_mouse_y;
bool wm_mouse_down;

static bool g_dragging;
static i32 g_drag_dx, g_drag_dy;

void wm_init(Surface *screen) { g_screen = screen; }

int wm_count(void)
{
    int n = 0;
    for (Window *w = g_windows; w; w = w->next)
        if (w->open)
            n++;
    return n;
}

Window *wm_find(int app)
{
    for (Window *w = g_windows; w; w = w->next)
        if (w->open && w->app == app)
            return w;
    return NULL;
}

Window *wm_focused(void) { return g_focus; }

void wm_focus(Window *w)
{
    if (!w || g_focus == w)
    {
        g_focus = w;
        return;
    }
    // move to the head of the list (top of the z-order)
    for (Window **pp = &g_windows; *pp; pp = &(*pp)->next)
    {
        if (*pp == w)
        {
            *pp = w->next;
            break;
        }
    }
    w->next = g_windows;
    g_windows = w;
    g_focus = w;
}

Window *wm_open(int app, const char *title, i32 w, i32 h, void (*draw)(Window *))
{
    Window *ex = wm_find(app);
    if (ex)
    {
        ex->minimized = false;
        wm_focus(ex);
        return ex;
    }
    Window *win = kzalloc(sizeof(Window));
    if (!win)
        return NULL;
    win->id = g_next_id++;
    win->app = app;
    win->buf = surface_new(w, h);
    if (!win->buf)
    {
        kfree(win);
        return NULL;
    }
    win->r.w = w;
    win->r.h = h;
    win->content_h = h - WM_HEADER;
    win->r.x = (g_screen->w - w) / 2 + (wm_count() % 3) * 24 - 24;
    win->r.y = (g_screen->h - h) / 2 + (wm_count() % 3) * 20 - 40;
    win->draw = draw;
    win->open = true;
    win->anim = 0.0;
    strcpy(win->title, title);
    win->next = g_windows;
    g_windows = win;
    g_focus = win;
    return win;
}

void wm_close(Window *w)
{
    if (!w)
        return;
    w->open = false;
    w->closing = true;
    for (Window **pp = &g_windows; *pp; pp = &(*pp)->next)
    {
        if (*pp == w)
        {
            *pp = w->next;
            break;
        }
    }
    w->next = NULL;
    if (g_focus == w)
        g_focus = g_windows;
    kfree(w->buf->px);
    kfree(w->buf);
    kfree(w);
}

void wm_close_app(int app)
{
    Window *w = wm_find(app);
    if (w)
        wm_close(w);
}

// Windows-style caption: flat title strip with the three glyph buttons on the
// right, minimise and maximise included, close turning red under the cursor.
#define CAPTION_BTN 46

// Windows caption glyphs are hairlines, not letters: a bar, a square and a
// cross, so they stay crisp at any scale.
static void caption_button(Surface *b, i32 x, i32 hdr, int kind, bool danger, bool hover)
{
    Rect r = {x, 0, CAPTION_BTN, hdr};
    if (hover)
        gfx_fill(b, r, danger ? 0xFFC42B1Cu : (P.layer3 & 0xFFFFFF) | 0xFF000000u);
    u32 c = hover && danger ? 0xFFFFFFFFu : P.text2;
    i32 cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    Surface *g = caption_glyph(kind, 16);
    if (g)
        gfx_blit_alpha(b, cx - 8, cy - 8, g, 255);
    else
        gfx_fill(b, (Rect){cx - 5, cy, 10, 1}, c);
}

static void window_draw(Window *w)
{
    Surface *b = w->buf;
    i32 hdr = WM_HEADER;
    Rect body = {0, 0, b->w, b->h};
    gfx_round(b, body, 10, (P.layer & 0xFFFFFF) | 0xFF000000u);
    gfx_hline(b, 0, b->w, hdr - 1, P.line);

    Font *ft = font_get(15);
    text(b, ft, 16, (hdr - ft->line_height) / 2, P.text, w->title);

    i32 bx = b->w - CAPTION_BTN;
    caption_button(b, bx, hdr, 0, false,
                   rect_has((Rect){bx, 0, CAPTION_BTN, hdr}, U.mx, U.my));
    caption_button(b, bx + CAPTION_BTN, hdr, 1, false,
                   rect_has((Rect){bx + CAPTION_BTN, 0, CAPTION_BTN, hdr}, U.mx, U.my));
    caption_button(b, bx + CAPTION_BTN * 2, hdr, 2, true,
                   rect_has((Rect){bx + CAPTION_BTN * 2, 0, CAPTION_BTN, hdr}, U.mx, U.my));

    if (w->draw)
        w->draw(w);
}

static void draw_window_on_screen(Window *w)
{
    double a = ease_out(CLAMP(w->anim, 0.0, 1.0));
    i32 grow = (i32)((1.0 - a) * 8.0);
    Rect r = {w->r.x + grow, w->r.y + grow + (i32)((1.0 - a) * 12.0), w->r.w - grow * 2,
              w->r.h - grow * 2};
    if (r.w <= 0 || r.h <= 0)
        return;

    gfx_shadow(g_screen, r, 10, 20, 8, 0x2E000000u);
    gfx_blit_alpha(g_screen, r.x, r.y, w->buf, (u32)(a * 255.0));
    gfx_round_border(g_screen, r, 10, 1, P.line_strong);
}

void wm_frame(void)
{
    // draw each open window content, then composite from the bottom of the list
    for (Window *w = g_windows; w; w = w->next)
    {
        if (!w->open)
            continue;
        i32 lx = wm_mouse_x - w->r.x;
        i32 ly = wm_mouse_y - w->r.y;
        bool down = wm_mouse_down;
        extern bool g_click_pending;
        extern i32 g_key_pending;
        extern char g_text_pending[32];
        extern i32 g_wheel_pending;
        ui_begin(w->buf, lx, ly, down, g_click_pending && g_focus == w, g_key_pending,
                 g_text_pending, g_wheel_pending, input_mods());
        window_draw(w);
        ui_end();
        w->anim += 0.14;
        if (w->anim > 1.0)
            w->anim = 1.0;
    }

    // composite the unfocused first so the focused one ends on top
    for (Window *w = g_windows; w; w = w->next)
        if (w->open && w != g_focus)
            draw_window_on_screen(w);
    if (g_focus && g_focus->open)
        draw_window_on_screen(g_focus);
}

void wm_draw_cursor(void)
{
    i32 x = wm_mouse_x, y = wm_mouse_y;
    // simple arrow glyph built from triangles
    for (i32 row = 0; row < 18; row++)
    {
        i32 width = row < 12 ? (row / 2 + 1) : (18 - row);
        if (width < 1)
            width = 1;
        if (y + row >= g_screen->h)
            break;
        gfx_fill(g_screen, (Rect){x + 1, y + row + 1, width, 1}, 0x50000000);
        gfx_fill(g_screen, (Rect){x, y + row, width, 1}, RGB(255, 255, 255));
    }
    for (i32 row = 0; row < 18; row++)
    {
        i32 width = row < 12 ? (row / 2 + 1) : (18 - row);
        if (width < 1)
            width = 1;
        if (y + row >= g_screen->h)
            break;
        gfx_fill(g_screen, (Rect){x + width - 1, y + row, 1, 1}, RGB(30, 32, 44));
        gfx_fill(g_screen, (Rect){x, y + row, 1, 1}, RGB(30, 32, 44));
    }
}

bool wm_modal_active(void)
{
    return g_focus && g_focus->modal;
}

void wm_handle_input(bool clicked)
{
    Window *top = NULL;
    for (Window *w = g_windows; w; w = w->next)
    {
        if (!w->open || w->minimized)
            continue;
        if (rect_has(w->r, wm_mouse_x, wm_mouse_y))
        {
            top = w;
            break;
        }
    }

    if (clicked && top)
    {
        if (g_focus != top)
        {
            wm_focus(top);
            return;
        }
        Rect closeb = {top->r.x + top->r.w - CAPTION_BTN, top->r.y, CAPTION_BTN, WM_HEADER};
        if (rect_has(closeb, wm_mouse_x, wm_mouse_y))
        {
            wm_close(top);
            return;
        }
        Rect hdr = {top->r.x, top->r.y, top->r.w, WM_HEADER};
        if (rect_has(hdr, wm_mouse_x, wm_mouse_y))
        {
            g_dragging = true;
            g_drag_dx = wm_mouse_x - top->r.x;
            g_drag_dy = wm_mouse_y - top->r.y;
        }
    }

    if (!wm_mouse_down)
        g_dragging = false;

    if (g_dragging && g_focus)
    {
        g_focus->r.x = CLAMP(wm_mouse_x - g_drag_dx, -g_focus->r.w + 120, g_screen->w - 120);
        g_focus->r.y = CLAMP(wm_mouse_y - g_drag_dy, 0, g_screen->h - 80);
    }
}
