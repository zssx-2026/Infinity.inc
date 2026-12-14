; Infinity OS - kernel entry (64-bit, entered from the boot loader)
BITS 64

section .entry
global _start
extern kmain
extern __bss_start
extern __bss_end

_start:
    cli
    mov rbx, rdi
    mov rsp, stack_top
    xor rbp, rbp

    ; zero the bss (the loader only copies the loaded image)
    mov rdi, __bss_start
    mov rcx, __bss_end
    sub rcx, rdi
    shr rcx, 3
    xor rax, rax
    cld
    rep stosq

    mov rdi, rbx
    call kmain

.halt:
    cli
    hlt
    jmp .halt

section .bss
align 16
stack_bottom:
    resb 262144
stack_top:
