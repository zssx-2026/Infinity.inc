// Infinity OS - core types and shared declarations
#pragma once

typedef unsigned char      u8;
typedef signed char        i8;
typedef unsigned short     u16;
typedef signed short       i16;
typedef unsigned int       u32;
typedef signed int         i32;
typedef unsigned long long u64;
typedef signed long long   i64;
typedef unsigned long      usize;

typedef _Bool bool;


#define true  1
#define false 0

#define NULL ((void *)0)
#define ARRAY_LEN(a) ((int)(sizeof(a) / sizeof((a)[0])))
#define MIN(a, b) ((a) < (b) ? (a) : (b))
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define CLAMP(v, lo, hi) ((v) < (lo) ? (lo) : ((v) > (hi) ? (hi) : (v)))
#define ALIGN_UP(v, a) (((v) + ((a) - 1)) & ~((a) - 1))
#define UNUSED(x) ((void)(x))

typedef struct
{
    i32 x, y, w, h;
} Rect;

static inline bool rect_has(Rect r, i32 x, i32 y)
{
    return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}
static inline Rect rect_overlap(Rect a, Rect b)
{
    i32 x0 = MAX(a.x, b.x), y0 = MAX(a.y, b.y);
    i32 x1 = MIN(a.x + a.w, b.x + b.w), y1 = MIN(a.y + a.h, b.y + b.h);
    Rect r = {x0, y0, MAX(0, x1 - x0), MAX(0, y1 - y0)};
    return r;
}

// ---- port io ----
static inline void outb(u16 port, u8 v)
{
    __asm__ volatile("outb %0, %1" ::"a"(v), "Nd"(port));
}
static inline u8 inb(u16 port)
{
    u8 r;
    __asm__ volatile("inb %1, %0" : "=a"(r) : "Nd"(port));
    return r;
}
static inline void outw(u16 port, u16 v)
{
    __asm__ volatile("outw %0, %1" ::"a"(v), "Nd"(port));
}
static inline u16 inw(u16 port)
{
    u16 r;
    __asm__ volatile("inw %1, %0" : "=a"(r) : "Nd"(port));
    return r;
}
static inline void outl(u16 port, u32 v)
{
    __asm__ volatile("outl %0, %1" ::"a"(v), "Nd"(port));
}
static inline u32 inl(u16 port)
{
    u32 r;
    __asm__ volatile("inl %1, %0" : "=a"(r) : "Nd"(port));
    return r;
}
static inline void io_wait(void) { outb(0x80, 0); }
static inline void cpu_hlt(void) { __asm__ volatile("hlt"); }
static inline void cpu_cli(void) { __asm__ volatile("cli"); }
static inline void cpu_sti(void) { __asm__ volatile("sti"); }
static inline u64 rdtsc(void)
{
    u32 lo, hi;
    __asm__ volatile("rdtsc" : "=a"(lo), "=d"(hi));
    return ((u64)hi << 32) | lo;
}

static inline double fsqrt(double v)
{
    double r;
    __asm__ volatile("sqrtsd %1, %0" : "=x"(r) : "xm"(v));
    return r;
}

// ---- lib ----
void *memcpy(void *d, const void *s, usize n);
void *memmove(void *d, const void *s, usize n);
void *memset(void *d, int c, usize n);
void fill_u32(u32 *dst, u32 value, usize count);
int memcmp(const void *a, const void *b, usize n);
usize strlen(const char *s);
int strcmp(const char *a, const char *b);
int strncmp(const char *a, const char *b, usize n);
int strcasecmp(const char *a, const char *b);
char *strcpy(char *d, const char *s);
char *strncpy(char *d, const char *s, usize n);
char *strcat(char *d, const char *s);
char *strchr(const char *s, int c);
int atoi(const char *s);
void itoa(i64 v, char *buf, int base);
void utoa(u64 v, char *buf, int base);
int snprintf(char *buf, usize n, const char *fmt, ...);
int vsnprintf(char *buf, usize n, const char *fmt, __builtin_va_list ap);
int str_starts(const char *s, const char *p);
int str_ends(const char *s, const char *p);
char upc(char c);
char loc(char c);
u32 utf8_next(const char **s);
int utf8_len(const char *s);

// ---- log / serial ----
void serial_init(void);
void serial_putc(char c);
void klog(const char *fmt, ...);
const char *klog_data(int *len);

// ---- panic ----
void panic(const char *fmt, ...) __attribute__((noreturn));

// ---- memory ----
void mm_init(void);
u64 mm_total_bytes(void);
u64 mm_used_bytes(void);
void *kmalloc(usize n);
void *kzalloc(usize n);
void kfree(void *p);

// gfx
void fb_init(void *addr, u32 w, u32 h, u32 pitch, u32 bpp);
