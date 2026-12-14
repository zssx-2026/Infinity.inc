; call helpers with the Microsoft x64 calling convention, so firmware
; protocol entry points are always reached with the right registers.
;   u64 efi_call3(void *fn, u64 a, u64 b, u64 c);
;   u64 efi_call4(void *fn, u64 a, u64 b, u64 c, u64 d);
global efi_call3
global efi_call4

section .text

efi_call3:
    ; rcx=fn rdx=a r8=b r9=c
    mov r10, rcx
    mov rcx, rdx
    mov rdx, r8
    mov r8, r9
    sub rsp, 40
    call r10
    add rsp, 40
    ret

efi_call4:
    ; rcx=fn rdx=a r8=b r9=c [rsp+0x28]=d
    mov r11, [rsp+0x28]
    mov r10, rcx
    mov rcx, rdx
    mov rdx, r8
    mov r8, r9
    mov r9, r11
    sub rsp, 40
    call r10
    add rsp, 40
    ret
