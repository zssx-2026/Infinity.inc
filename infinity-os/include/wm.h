#pragma once

#include "gfx.h"
#include "ui.h"

typedef struct Window
{
    int id;
    int app;
    Rect r;
    i32 content_h;
    char title[80];
    Surface *buf;
    bool open, minimized, closing, modal;
    double anim;
    i32 scroll;
    void (*draw)(struct Window *);
    struct Window *next;
} Window;

void wm_init(Surface *screen);
Window *wm_open(int app, const char *title, i32 w, i32 h, void (*draw)(Window *));
Window *wm_find(int app);
void wm_close(Window *w);
void wm_close_app(int app);
void wm_focus(Window *w);
Window *wm_focused(void);
int wm_count(void);
void wm_frame(void);
void wm_draw_cursor(void);
void wm_handle_input(bool clicked);
bool wm_modal_active(void);

extern i32 wm_mouse_x, wm_mouse_y;
extern bool wm_mouse_down;

#define WM_HEADER 46
