#include "kernel.h"

// ---------------- string ----------------
void *memcpy(void *d, const void *s, usize n)
{
    void *ret = d;
    __asm__ volatile("rep movsb"
                     : "+D"(d), "+S"(s), "+c"(n)
                     :
                     : "memory");
    return ret;
}

void fill_u32(u32 *dst, u32 value, usize count)
{
    __asm__ volatile("rep stosl"
                     : "+D"(dst), "+c"(count)
                     : "a"(value)
                     : "memory");
}

void *memmove(void *d, const void *s, usize n)
{
    u8 *dd = d;
    const u8 *ss = s;
    if (dd == ss)
        return d;
    if (dd < ss)
    {
        while (n--)
            *dd++ = *ss++;
    }
    else
    {
        dd += n;
        ss += n;
        while (n--)
            *--dd = *--ss;
    }
    return d;
}

void *memset(void *d, int c, usize n)
{
    void *ret = d;
    __asm__ volatile("rep stosb"
                     : "+D"(d), "+c"(n)
                     : "a"(c)
                     : "memory");
    return ret;
}

int memcmp(const void *a, const void *b, usize n)
{
    const u8 *x = a, *y = b;
    while (n--)
    {
        if (*x != *y)
            return (int)*x - (int)*y;
        x++;
        y++;
    }
    return 0;
}

usize strlen(const char *s)
{
    usize n = 0;
    while (s[n])
        n++;
    return n;
}

int strcmp(const char *a, const char *b)
{
    while (*a && *a == *b)
    {
        a++;
        b++;
    }
    return (int)(u8)*a - (int)(u8)*b;
}

int strncmp(const char *a, const char *b, usize n)
{
    while (n-- && *a && *a == *b)
    {
        a++;
        b++;
    }
    if (n == (usize)-1)
        return 0;
    return (int)(u8)*a - (int)(u8)*b;
}

char upc(char c) { return (c >= 'a' && c <= 'z') ? (char)(c - 32) : c; }
char loc(char c) { return (c >= 'A' && c <= 'Z') ? (char)(c + 32) : c; }

int strcasecmp(const char *a, const char *b)
{
    while (*a && loc(*a) == loc(*b))
    {
        a++;
        b++;
    }
    return (int)(u8)loc(*a) - (int)(u8)loc(*b);
}

char *strcpy(char *d, const char *s)
{
    char *r = d;
    while ((*d++ = *s++))
        ;
    return r;
}

char *strncpy(char *d, const char *s, usize n)
{
    char *r = d;
    while (n && (*d = *s))
    {
        d++;
        s++;
        n--;
    }
    while (n--)
        *d++ = 0;
    return r;
}

char *strcat(char *d, const char *s)
{
    strcpy(d + strlen(d), s);
    return d;
}

char *strchr(const char *s, int c)
{
    while (*s)
    {
        if (*s == (char)c)
            return (char *)s;
        s++;
    }
    return c == 0 ? (char *)s : NULL;
}

int str_starts(const char *s, const char *p)
{
    while (*p)
    {
        if (*s++ != *p++)
            return 0;
    }
    return 1;
}

int str_ends(const char *s, const char *p)
{
    usize ls = strlen(s), lp = strlen(p);
    if (lp > ls)
        return 0;
    return strcmp(s + ls - lp, p) == 0;
}

int atoi(const char *s)
{
    int sign = 1, v = 0;
    while (*s == ' ')
        s++;
    if (*s == '-')
    {
        sign = -1;
        s++;
    }
    else if (*s == '+')
        s++;
    while (*s >= '0' && *s <= '9')
        v = v * 10 + (*s++ - '0');
    return v * sign;
}

void utoa(u64 v, char *buf, int base)
{
    char tmp[68];
    int i = 0;
    if (v == 0)
    {
        buf[0] = '0';
        buf[1] = 0;
        return;
    }
    while (v)
    {
        int d = (int)(v % (u64)base);
        tmp[i++] = (char)(d < 10 ? '0' + d : 'a' + d - 10);
        v /= (u64)base;
    }
    int j = 0;
    while (i)
        buf[j++] = tmp[--i];
    buf[j] = 0;
}

void itoa(i64 v, char *buf, int base)
{
    if (v < 0 && base == 10)
    {
        buf[0] = '-';
        utoa((u64)(-v), buf + 1, base);
    }
    else
        utoa((u64)v, buf, base);
}

// ---------------- utf8 ----------------
u32 utf8_next(const char **s)
{
    const u8 *p = (const u8 *)*s;
    u32 c = *p;
    if (c == 0)
        return 0;
    if (c < 0x80)
    {
        *s = (const char *)(p + 1);
        return c;
    }
    int n = 0;
    if ((c & 0xE0) == 0xC0)
    {
        c &= 0x1F;
        n = 1;
    }
    else if ((c & 0xF0) == 0xE0)
    {
        c &= 0x0F;
        n = 2;
    }
    else if ((c & 0xF8) == 0xF0)
    {
        c &= 0x07;
        n = 3;
    }
    else
    {
        *s = (const char *)(p + 1);
        return '?';
    }
    p++;
    while (n-- && (*p & 0xC0) == 0x80)
        c = (c << 6) | (*p++ & 0x3F);
    *s = (const char *)p;
    return c;
}

int utf8_len(const char *s)
{
    int n = 0;
    while (*s)
    {
        utf8_next(&s);
        n++;
    }
    return n;
}

// ---------------- formatted output ----------------
static void emit(char **out, usize *left, char c, char *buf, usize n)
{
    if (*left > 1)
    {
        **out = c;
        (*out)++;
        (*left)--;
    }
    (void)buf;
    (void)n;
}

int vsnprintf(char *buf, usize n, const char *fmt, __builtin_va_list ap)
{
    char *out = buf;
    usize left = n;
    char tmp[72];

    while (*fmt)
    {
        if (*fmt != '%')
        {
            emit(&out, &left, *fmt++, buf, n);
            continue;
        }
        fmt++;
        int zero = 0, width = 0, longs = 0;
        if (*fmt == '0')
        {
            zero = 1;
            fmt++;
        }
        while (*fmt >= '0' && *fmt <= '9')
            width = width * 10 + (*fmt++ - '0');
        while (*fmt == 'l')
        {
            longs++;
            fmt++;
        }
        if (*fmt == 'z')
        {
            longs = 1;
            fmt++;
        }
        char conv = *fmt++;
        const char *s = NULL;
        int slen = 0;
        switch (conv)
        {
        case 'd':
        case 'i':
        {
            i64 v = longs ? __builtin_va_arg(ap, i64) : (i64)__builtin_va_arg(ap, int);
            itoa(v, tmp, 10);
            s = tmp;
            break;
        }
        case 'u':
        case 'x':
        case 'X':
        {
            u64 v = longs ? __builtin_va_arg(ap, u64) : (u64)__builtin_va_arg(ap, u32);
            utoa(v, tmp, conv == 'u' ? 10 : 16);
            if (conv == 'X')
                for (char *p = tmp; *p; p++)
                    *p = (char)((*p >= 'a' && *p <= 'f') ? *p - 32 : *p);
            s = tmp;
            break;
        }
        case 'c':
            tmp[0] = (char)__builtin_va_arg(ap, int);
            tmp[1] = 0;
            s = tmp;
            break;
        case 's':
            s = __builtin_va_arg(ap, const char *);
            if (!s)
                s = "(null)";
            break;
        case 'p':
            utoa((u64)(usize)__builtin_va_arg(ap, void *), tmp, 16);
            s = tmp;
            break;
        case '%':
            tmp[0] = '%';
            tmp[1] = 0;
            s = tmp;
            break;
        default:
            tmp[0] = '%';
            tmp[1] = conv;
            tmp[2] = 0;
            s = tmp;
            break;
        }
        slen = (int)strlen(s);
        if (width > slen)
        {
            char pad = zero ? '0' : ' ';
            for (int i = slen; i < width; i++)
                emit(&out, &left, pad, buf, n);
        }
        for (const char *p = s; *p; p++)
            emit(&out, &left, *p, buf, n);
    }
    if (n)
        *out = 0;
    return (int)(out - buf);
}

int snprintf(char *buf, usize n, const char *fmt, ...)
{
    __builtin_va_list ap;
    __builtin_va_start(ap, fmt);
    int r = vsnprintf(buf, n, fmt, ap);
    __builtin_va_end(ap);
    return r;
}

// ---------------- serial ----------------
void serial_init(void)
{
    outb(0x3F8 + 1, 0x00);
    outb(0x3F8 + 3, 0x80);
    outb(0x3F8 + 0, 0x03);
    outb(0x3F8 + 1, 0x00);
    outb(0x3F8 + 3, 0x03);
    outb(0x3F8 + 2, 0xC7);
    outb(0x3F8 + 4, 0x0B);
}

void serial_putc(char c)
{
    for (int i = 0; i < 100000; i++)
        if (inb(0x3F8 + 5) & 0x20)
            break;
    outb(0x3F8, (u8)c);
}

// ---------------- klog ----------------
#define KLOG_SZ 16384
static char g_klog[KLOG_SZ];
static int g_klog_len;

const char *klog_data(int *len)
{
    if (len)
        *len = g_klog_len;
    return g_klog;
}

void klog(const char *fmt, ...)
{
    char buf[1024];
    __builtin_va_list ap;
    __builtin_va_start(ap, fmt);
    int n = vsnprintf(buf, sizeof buf, fmt, ap);
    __builtin_va_end(ap);
    for (int i = 0; i < n; i++)
        serial_putc(buf[i]);
    for (int i = 0; i < n && g_klog_len < KLOG_SZ - 1; i++)
        g_klog[g_klog_len++] = buf[i];
    g_klog[g_klog_len] = 0;
}

void crash_record(const char *reason)
{
    extern struct FsNode *fs_root(void);
    extern struct FsNode *fs_resolve(const char *path);
    extern struct FsNode *fs_create(void *dir, const char *name, _Bool is_dir);
    extern _Bool fs_write(void *f, const void *data, unsigned int len);
    void *root = fs_root();
    if (!root)
        return;
    void *sys = fs_resolve("/System");
    if (!sys)
        return;
    void *f = fs_resolve("/System/crash.log");
    if (!f)
        f = fs_create(sys, "crash.log", 0);
    if (!f)
        return;
    extern _Bool fs_append(void *f, const char *text);
    fs_write(f, "", 0);
    fs_append(f, "*** KERNEL PANIC: ");
    fs_append(f, reason);
    fs_append(f, "\n");
    // the tree only lives in memory: flush it so the next boot can offer the
    // record to the user instead of losing it with this kernel
    extern int ifs_save_tree(void);
    ifs_save_tree();
}

void panic(const char *fmt, ...)
{
    char buf[1024];
    __builtin_va_list ap;
    __builtin_va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    __builtin_va_end(ap);
    klog("\n*** KERNEL PANIC: %s\n", buf);
    crash_record(buf);
    for (;;)
        cpu_hlt();
}
