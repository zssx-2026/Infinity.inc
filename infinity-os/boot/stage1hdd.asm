; Infinity OS - stage 1 for an installed disk (MBR at LBA 0)
; Reads stage 2 and the kernel image from fixed LBAs, then hands over.
BITS 16
org 0x7C00

STAGE2_LBA  equ 64
STAGE2_SECS equ 4
STAGE2_SEG  equ 0x07E0
KERN_SEG    equ 0x0860

start:
    cli
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7C00
    sti
    mov [drive], dl

    ; ---- stage 2
    mov eax, STAGE2_LBA
    mov [dap + 8], eax
    mov dword [dap + 12], 0
    mov word [dap + 2], STAGE2_SECS
    mov word [dap + 4], 0
    mov word [dap + 6], STAGE2_SEG
    mov si, dap
    mov ah, 0x42
    mov dl, [drive]
    int 0x13
    jc .fail

    ; ---- kernel, one sector at a time so the segment never wraps
    mov cx, [kern_secs]
    mov eax, [kern_lba]
    mov word [cur_lba], ax
    mov word [cur_seg], KERN_SEG
.kl:
    push cx
    mov eax, 0
    mov ax, [cur_lba]
    mov [dap + 8], eax
    mov dword [dap + 12], 0
    mov word [dap + 2], 1
    mov word [dap + 4], 0
    mov ax, [cur_seg]
    mov [dap + 6], ax
    mov si, dap
    mov ah, 0x42
    mov dl, [drive]
    int 0x13
    jc .fail
    inc word [cur_lba]
    add word [cur_seg], 32
    pop cx
    loop .kl

    jmp 0x0000:0x7E0C

.fail:
    mov si, msg_err
    call puts
    cli
.h:
    hlt
    jmp .h

puts:
    pusha
.l:
    lodsb
    test al, al
    jz .d
    mov ah, 0x0E
    mov bx, 0x0007
    int 0x10
    jmp .l
.d:
    popa
    ret

drive:    db 0
cur_lba:  dw 0
cur_seg:  dw 0
msg_err:  db "Infinity: disk read error", 13, 10, 0

align 8
dap:
    db 0x10, 0
    dw 1
    dw 0
    dw 0
    dq 0

times 0x1B8-($-$$) db 0
kern_lba:  dd 128
kern_secs: dw 128
dw 0

times 510-($-$$) db 0
dw 0xAA55
