; Infinity OS - stage 2 loader
; Entered at 0x7E00 with the kernel image already resident at 0x9E00.
; Sets a VBE linear framebuffer, records the boot info block, builds page
; tables, relocates the kernel to 0x100000 and enters long mode.
BITS 16
org 0x7E00

; patched by tools/mkiso.py
kern_size:   dd 0
payload_lba: dd 0
payload_len: dd 0
start:
    mov [drive], dl
    xor ax, ax
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov sp, 0x7B00


    call boot_menu

    mov si, msg_self
    call puts
    mov si, msg_boot
    call puts

    call enable_a20
    mov si, msg_a20
    call puts

    call e820_map
    mov si, msg_mem
    call puts

    call set_video
    mov si, msg_vbe
    call puts

    call build_paging
    mov si, msg_pm
    call puts

    call relocate_kernel
    jmp enter_long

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

enable_a20:
    in al, 0x92
    or al, 0x02
    and al, 0xFE
    out 0x92, al
    ret

e820_map:
    mov edi, E820_BUF
    xor ebx, ebx
    xor bp, bp
.next:
    mov eax, 0xE820
    mov edx, 0x534D4150
    mov ecx, 24
    int 0x15
    jc .done
    cmp eax, 0x534D4150
    jne .done
    add di, 24
    inc bp
    cmp bp, 20
    jae .done
    test ebx, ebx
    jz .done
    jmp .next
.done:
    mov [INFO + 0x140], bp
    mov [INFO + 0x144], dword E820_BUF

    ; also record conventional memory size (KiB above 1 MiB) via int 15h/e801
    mov ax, 0xE801
    int 0x15
    jc .nomem
    movzx eax, ax
    mov ebx, eax
    movzx ecx, bx
    movzx eax, cx
    ; cx = KiB between 1 and 16 MiB, dx = 64 KiB blocks above 16 MiB
    movzx edx, dx
    shl edx, 6                       ; -> KiB
    add eax, edx
    mov [INFO + 0x1C], eax
.nomem:
    ret

set_video:
    mov si, modes
.try:
    lodsw
    test ax, ax
    jz .fail
    mov [want_mode], ax
    mov bx, ax
    or bx, 0x4000
    mov ax, 0x4F02
    int 0x10
    cmp ax, 0x004F
    jne .try

    mov ax, 0x4F01
    mov cx, [want_mode]
    mov bx, VBE_BUF >> 4
    mov es, bx
    xor di, di
    int 0x10
    cmp ax, 0x004F
    jne .next_mode

    mov eax, [VBE_BUF + 0x28]
    test eax, eax
    jz .next_mode

    xor ax, ax
    mov es, ax
    mov [INFO + 0], dword 0x494E4649
    mov [INFO + 4], eax
    movzx eax, word [VBE_BUF + 0x12]
    mov [INFO + 8], eax
    movzx eax, word [VBE_BUF + 0x14]
    mov [INFO + 12], eax
    movzx eax, word [VBE_BUF + 0x10]
    mov [INFO + 16], eax
    movzx eax, byte [VBE_BUF + 0x19]
    mov [INFO + 20], eax
    movzx eax, byte [drive]
    mov [INFO + 24], eax
    mov eax, [payload_lba]
    mov [INFO + 0x148], eax
    mov eax, [payload_len]
    mov [INFO + 0x14C], eax
    ret
.next_mode:
    xor ax, ax
    mov es, ax
    mov si, [mode_ptr]
    add si, 2
    mov [mode_ptr], si
    jmp .try
.fail:
    mov si, msg_novbe
    call puts
    cli
    hlt
    jmp $

build_paging:
    mov edi, PML4
    xor eax, eax
    mov ecx, 6 * 1024 / 4
    rep stosd

    mov dword [PML4], PDPT | 3
    mov dword [PML4 + 4], 0

    xor ecx, ecx
.pdpt:
    mov eax, PDS
    mov edx, ecx
    shl edx, 12
    add eax, edx
    or eax, 3
    mov [PDPT + ecx * 8], eax
    mov dword [PDPT + ecx * 8 + 4], 0

    mov edi, PDS
    mov edx, ecx
    shl edx, 12
    add edi, edx
    mov ebx, ecx
    shl ebx, 30
    xor edx, edx
.pd:
    mov eax, edx
    shl eax, 21
    add eax, ebx
    or eax, 0x83
    mov [edi + edx * 8], eax
    mov dword [edi + edx * 8 + 4], 0
    inc edx
    cmp edx, 512
    jne .pd
    inc ecx
    cmp ecx, 4
    jne .pdpt
    ret

; copies the kernel out of the boot image and gives DS/ES a 4 GiB limit
relocate_kernel:
    cli
    lgdt [gdt_desc]
    mov eax, cr0
    or al, 1
    mov cr0, eax
    mov ax, 0x10
    mov es, ax
    mov ds, ax
    mov fs, ax
    mov gs, ax
    mov eax, cr0
    and al, 0xFE
    mov cr0, eax

    mov esi, KERN_SRC
    mov edi, KERNEL_LIN
    mov ecx, [kern_size]
    shr ecx, 2
    cld
.copy:
    a32 mov eax, [esi]
    a32 mov [edi], eax
    a32 add esi, 4
    a32 add edi, 4
    dec ecx
    jnz .copy
    ret

enter_long:
    cli
    mov eax, cr4
    or eax, 0x20
    or eax, 0x600
    mov cr4, eax
    mov eax, PML4
    mov cr3, eax

    mov ecx, 0xC0000080
    rdmsr
    or eax, 0x100
    wrmsr

    mov eax, cr0
    or eax, 0x80000001
    and eax, 0xFFFFFFF3
    mov cr0, eax

    jmp 0x08:long_entry

BITS 64
long_entry:
    mov ax, 0x10
    mov ds, ax
    mov es, ax
    mov ss, ax
    mov fs, ax
    mov gs, ax
    mov rsp, 0x90000
    mov rdi, INFO
    mov rax, KERNEL_LIN
    jmp rax

BITS 16

; ------------------------------------------------------------------- menu
boot_menu:
    pusha
    mov si, mnu_title
    call puts_nl
    mov si, mnu_item1
    call puts_nl
    mov si, mnu_item2
    call puts_nl
    mov si, mnu_item3
    call puts_nl
    mov si, mnu_hint
    call puts_nl
    mov byte [msec], 30
.wait:
    mov ah, 0x86
    mov cx, 0x000F
    mov dx, 0x4240
    int 0x15
    dec byte [msec]
    jz .go
    mov ah, 0x01
    int 0x16
    jz .wait
    mov ah, 0x00
    int 0x16
    cmp al, 0x0D
    je .go
    cmp al, 0x1B
    je .go
    jmp .wait
.go:
    popa
    ret

puts_nl:
    call puts
    mov al, 13
    call putc1
    mov al, 10
    call putc1
    ret

putc1:
    push ax
    push bx
    mov ah, 0x0E
    mov bx, 0x0007
    int 0x10
    pop bx
    pop ax
    ret

mnu_title: db 13, 10, "  Infinity Boot", 13, 10, 0
mnu_item1: db "  > Infinity OS 26.01p1 (A:)", 0
mnu_item2: db "    Infinity OS 26.01p1 (safe mode)", 0
mnu_item3: db "    Boot from optical disc", 0
mnu_hint:  db 13, 10, "  starting in 30s, press Enter to boot now", 13, 10, 0
msec:      db 30

; -------------------------------------------------------------------- data
PML4       equ 0x1000
PDPT       equ 0x2000
PDS        equ 0x3000
VBE_BUF    equ 0x5000
E820_BUF   equ 0x5800
INFO       equ 0x7000
KERN_SRC   equ 0x7E00 + 2048   ; stage 2 lives at 0x7E00 and is 2 KiB
KERNEL_LIN equ 0x100000

drive:      db 0
want_mode:  dw 0
mode_ptr:   dw modes

modes:      dw 0x145, 0x144, 0x143, 0x142, 0x11B, 0x118, 0
msg_self:   db 13, 10, "Infinity OS", 13, 10, 0
msg_boot:   db "  hardware check", 13, 10, 0
msg_a20:    db "  memory addressing", 13, 10, 0
msg_mem:    db "  memory map", 13, 10, 0
msg_vbe:    db "  graphics", 13, 10, 0
msg_pm:     db "  starting system", 13, 10, 0
msg_novbe:  db "  no VBE mode", 13, 10, 0

align 8
gdt_desc:
    dw gdt_end - gdt - 1
    dd gdt
gdt:
    dq 0
    dq 0x00AF9A000000FFFF
    dq 0x00CF92000000FFFF
gdt_end:

times 2048-($-$$) db 0
