ENTRY(_start)
OUTPUT_FORMAT(elf64-x86-64)

KERNEL_BASE = 0x100000;

SECTIONS
{
    . = KERNEL_BASE;

    .entry : ALIGN(16)
    {
        KEEP(*(.entry))
    }

    .text : ALIGN(16)
    {
        *(.text .text.*)
    }

    .rodata : ALIGN(16)
    {
        *(.rodata .rodata.*)
    }

    .data : ALIGN(16)
    {
        *(.data .data.*)
    }

    __bss_start = .;

    .bss : ALIGN(16)
    {
        *(COMMON)
        *(.bss .bss.*)
    }

    __bss_end = .;
    kernel_end = .;

    /DISCARD/ :
    {
        *(.comment)
        *(.eh_frame)
        *(.note .note.*)
        *(.debug*)
    }
}
