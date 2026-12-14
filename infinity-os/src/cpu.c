#include "kernel.h"
#include "sys.h"

typedef struct
{
    u16 off_low;
    u16 sel;
    u8 ist;
    u8 flags;
    u16 off_mid;
    u32 off_high;
    u32 zero;
} __attribute__((packed)) IdtEntry;

typedef struct
{
    u16 limit;
    u64 base;
} __attribute__((packed)) IdtPtr;

static IdtEntry g_idt[256];
static IdtPtr g_idtp;

extern void isr0(void);
extern void isr1(void);
extern void isr2(void);
extern void isr3(void);
extern void isr4(void);
extern void isr5(void);
extern void isr6(void);
extern void isr7(void);
extern void isr8(void);
extern void isr9(void);
extern void isr10(void);
extern void isr11(void);
extern void isr12(void);
extern void isr13(void);
extern void isr14(void);
extern void isr15(void);
extern void isr16(void);
extern void isr17(void);
extern void isr18(void);
extern void isr19(void);
extern void isr20(void);
extern void isr21(void);
extern void isr22(void);
extern void isr23(void);
extern void isr24(void);
extern void isr25(void);
extern void isr26(void);
extern void isr27(void);
extern void isr28(void);
extern void isr29(void);
extern void isr30(void);
extern void isr31(void);
extern void irq0(void);
extern void irq1(void);
extern void irq2(void);
extern void irq3(void);
extern void irq4(void);
extern void irq5(void);
extern void irq6(void);
extern void irq7(void);
extern void irq8(void);
extern void irq9(void);
extern void irq10(void);
extern void irq11(void);
extern void irq12(void);
extern void irq13(void);
extern void irq14(void);
extern void irq15(void);

static void *const g_stubs[] = {
    isr0, isr1, isr2, isr3, isr4, isr5, isr6, isr7, isr8, isr9, isr10, isr11,
    isr12, isr13, isr14, isr15, isr16, isr17, isr18, isr19, isr20, isr21, isr22,
    isr23, isr24, isr25, isr26, isr27, isr28, isr29, isr30, isr31,
    irq0, irq1, irq2, irq3, irq4, irq5, irq6, irq7, irq8, irq9, irq10, irq11,
    irq12, irq13, irq14, irq15,
};

static void idt_set(int v, void *fn)
{
    u64 addr = (u64)(usize)fn;
    g_idt[v].off_low = (u16)(addr & 0xFFFF);
    g_idt[v].sel = 0x08;
    g_idt[v].ist = 0;
    g_idt[v].flags = 0x8E;
    g_idt[v].off_mid = (u16)((addr >> 16) & 0xFFFF);
    g_idt[v].off_high = (u32)(addr >> 32);
    g_idt[v].zero = 0;
}

void irq_mask(u8 irq)
{
    u16 port = irq < 8 ? 0x21 : 0xA1;
    u8 bit = irq < 8 ? irq : (u8)(irq - 8);
    outb(port, inb(port) | (1 << bit));
}

void irq_unmask(u8 irq)
{
    u16 port = irq < 8 ? 0x21 : 0xA1;
    u8 bit = irq < 8 ? irq : (u8)(irq - 8);
    outb(port, inb(port) & (u8)~(1 << bit));
}

void irq_disable_all(void)
{
    outb(0x21, 0xFF);
    outb(0xA1, 0xFF);
}

static const char *exc_name(u64 v)
{
    switch (v)
    {
    case 0: return "divide by zero";
    case 6: return "invalid opcode";
    case 8: return "double fault";
    case 13: return "general protection fault";
    case 14: return "page fault";
    case 3: return "breakpoint";
    default: return "cpu exception";
    }
}

void isr_handler(Regs *r)
{
    if (r->vector >= 32 && r->vector < 48)
    {
        u8 irq = (u8)(r->vector - 32);
        if (irq >= 8)
            outb(0xA0, 0x20);
        outb(0x20, 0x20);
        extern void irq_dispatch(u8 irq);
        irq_dispatch(irq);
        return;
    }

    u64 cr2 = 0;
    if (r->vector == 14)
        __asm__ volatile("mov %%cr2, %0" : "=r"(cr2));
    klog("[fault] vector=%lu (%s) rip=%p err=%lx cr2=%p\n", r->vector, exc_name(r->vector),
         (void *)r->rip, r->err, (void *)cr2);
    panic("unhandled '%s' at rip=%p err=%lx", exc_name(r->vector), (void *)r->rip, r->err);
}

void cpu_init(void)
{
    g_idtp.limit = (u16)(sizeof(g_idt) - 1);
    g_idtp.base = (u64)(usize)&g_idt;
    memset(g_idt, 0, sizeof g_idt);
    for (int i = 0; i < 48; i++)
        idt_set(i, g_stubs[i]);

    // remap the PICs to 0x20 / 0x28
    outb(0x20, 0x11);
    io_wait();
    outb(0xA0, 0x11);
    io_wait();
    outb(0x21, 0x20);
    io_wait();
    outb(0xA1, 0x28);
    io_wait();
    outb(0x21, 0x04);
    io_wait();
    outb(0xA1, 0x02);
    io_wait();
    outb(0x21, 0x01);
    io_wait();
    outb(0xA1, 0x01);
    io_wait();
    outb(0x21, 0x00);
    outb(0xA1, 0x00);

    __asm__ volatile("lidt %0" ::"m"(g_idtp));
    klog("[cpu] idt loaded, pic remapped\n");
}
