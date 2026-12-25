#pragma once

#include "kernel.h"

typedef struct
{
    u64 r15, r14, r13, r12, r11, r10, r9, r8;
    u64 rbp, rdi, rsi, rdx, rcx, rbx, rax;
    u64 vector, err;
    u64 rip, cs, rflags, rsp, ss;
} Regs;

void cpu_init(void);
void irq_mask(u8 irq);
void irq_unmask(u8 irq);
void irq_disable_all(void);

// ---- timer ----
void timer_init(void);
u64 timer_ticks(void);
u64 millis(void);
void sleep_ms(u64 ms);

// ---- rtc ----
void rtc_read(int *y, int *mo, int *d, int *h, int *mi, int *s, int *wday);

// ---- input events ----
enum
{
    EV_KEY = 1,      // a = key code (see KEY_*), b = 1 pressed / 0 released
    EV_MOUSE_MOVE,   // a,b = dx,dy
    EV_MOUSE_DOWN,   // a = button (0 left, 1 right, 2 middle)
    EV_MOUSE_UP,     // a = button
    EV_MOUSE_WHEEL,  // a = delta
    EV_TICK,
};

#define KEY_ESC 0x1B
#define KEY_BACKSPACE 0x08
#define KEY_TAB 0x09
#define KEY_ENTER 0x0D
#define KEY_UP 0x101
#define KEY_DOWN 0x102
#define KEY_LEFT 0x103
#define KEY_RIGHT 0x104
#define KEY_DELETE 0x105
#define KEY_HOME 0x106
#define KEY_END 0x107
#define KEY_F12 0x110

typedef struct
{
    int type;
    i32 a, b, c;
} Event;

#define EVENT_QUEUE 512
void ev_push(int type, i32 a, i32 b, i32 c);
bool ev_pop(Event *e);
void input_init(void);
void input_poll(void);
int input_mods(void);
#define MOD_SHIFT 1
#define MOD_CTRL 2
#define MOD_ALT 4

// ---- display driver ---- (PS/2 mouse/timer live in input.c)
