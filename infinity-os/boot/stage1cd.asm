; Infinity OS - stage 1 (ISO path)
; The BIOS loads the whole boot image at 0x7C00: this sector, then stage 2 at
; 0x7E00, then the kernel image at 0x9E00. Nothing is read from the disc.
BITS 16
org 0x7C00

start:
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7C00
    jmp 0x0000:0x7E00

times 510-($-$$) db 0
dw 0xAA55
