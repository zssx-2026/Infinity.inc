; Infinity OS - stage 1 boot sector
; The BIOS loads the whole boot image (this sector, stage 2 at 0x7E00 and the
; kernel at 0x9200) at 0x7C00, so stage 1 only hands over control.
BITS 16
org 0x7C00

start:
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7C00
    jmp 0x0000:0x7E0C

times 510-($-$$) db 0
dw 0xAA55
