# Infinity OS build system
# Run inside WSL (Ubuntu). Produces build/Infinity-<ver>-amd64.iso with the
# kernel booted by the OS's own two stage loader (no external boot loader).

VERSION    := 1.0

CC         := gcc
NASM       := nasm
CFLAGS     := -std=gnu11 -Os -g -Wall -Wextra -Wno-unused-parameter \
              -ffreestanding -fno-stack-protector -fno-pic -fno-pie \
              -fno-asynchronous-unwind-tables -mno-red-zone -mcmodel=kernel \
              -mno-avx -fno-math-errno -Iinclude -Wno-attributes -fno-common -fno-builtin
LDFLAGS    := -T boot/linker.ld -nostdlib -static -no-pie -z max-page-size=0x1000

SRC_C      := $(wildcard src/*.c)
SRC_ASM    := $(wildcard src/*.asm)
OBJ        := $(patsubst src/%.c,build/obj/%.o,$(SRC_C)) \
              $(patsubst src/%.asm,build/obj/%.o,$(SRC_ASM))

FONT_SIZES := 13 15 19 27
ASSETS     := $(foreach s,$(FONT_SIZES),assets/font_$(s).bin)
ASSET_OBJ  := $(patsubst assets/%.bin,build/obj/asset_%.o,$(ASSETS))

KERNEL_ELF := build/infinity.elf
KERNEL_BIN := build/infinity.bin
ISO        := build/Infinity-$(VERSION)-amd64.iso

.PHONY: all kernel iso assets clean run

all: iso

kernel: $(KERNEL_BIN)

assets: $(ASSETS)

tools/charset.txt: FORCE
	python3 tools/mkcharset.py

FORCE:

assets/font_%.bin: tools/genfont.py tools/charset.txt
	@mkdir -p assets
	python3 tools/genfont.py $* $@

build/obj/%.o: src/%.c include/*.h
	@mkdir -p build/obj
	$(CC) $(CFLAGS) -c $< -o $@

build/obj/%.o: src/%.asm
	@mkdir -p build/obj
	$(NASM) -f elf64 $< -o $@

build/obj/entry.o: boot/entry.asm
	@mkdir -p build/obj
	$(NASM) -f elf64 $< -o $@

$(KERNEL_ELF): $(OBJ) build/obj/entry.o boot/linker.ld
	$(CC) $(LDFLAGS) -o $@ $(OBJ) build/obj/entry.o

$(KERNEL_BIN): $(KERNEL_ELF)
	objcopy -O binary $< $@
	@echo "kernel: $$(stat -c%s $@) bytes"

build/stage1.bin: boot/stage1.asm
	@mkdir -p build
	$(NASM) -f bin $< -o $@

build/stage2.bin: boot/stage2.asm
	@mkdir -p build
	$(NASM) -f bin $< -o $@

build/stage1hdd.bin: boot/stage1hdd.asm
	@mkdir -p build
	$(NASM) -f bin $< -o $@

build/payload.bin: tools/mkpayload.py $(ASSETS) build/stage1hdd.bin build/stage2.bin $(KERNEL_BIN)
	python3 tools/mkpayload.py $@ $(foreach s,$(FONT_SIZES),font$(s)=assets/font_$(s).bin) 	  boot1=build/stage1hdd.bin boot2=build/stage2.bin kern=$(KERNEL_BIN)

build/BOOTX64.EFI: boot/efi.c
	@mkdir -p build
	$(CC) -c boot/efi.c -o build/efi.o -ffreestanding -fno-stack-protector -fno-builtin -mno-red-zone -fno-asynchronous-unwind-tables -O2
	$(LD) -m i386pep --subsystem 10 --image-base 0x10000000 --enable-reloc-section -e efi_main -o $@ build/efi.o
	objcopy --remove-section .comment $@

build/esp.img: build/BOOTX64.EFI $(KERNEL_BIN) build/payload.bin
	@mkdir -p build/espdir/EFI/BOOT
	cp build/BOOTX64.EFI build/espdir/EFI/BOOT/BOOTX64.EFI
	cp $(KERNEL_BIN) build/espdir/kernel.bin
	cp build/payload.bin build/espdir/payload.bin
	rm -f $@
	python3 tools/mkesp.py $@ build/espdir

$(ISO): $(KERNEL_BIN) build/stage1.bin build/stage2.bin build/payload.bin tools/mkiso.py
	python3 tools/mkiso.py build/stage1.bin build/stage2.bin $(KERNEL_BIN) build/payload.bin $@ $(shell test -s build/esp.img && echo build/esp.img)

iso: $(ISO)

scratch:
	sh tools/shrink.sh

clean:
	rm -rf build

run: $(ISO)
	qemu-system-x86_64 -cdrom $(ISO) -m 512 -serial stdio -display none -no-reboot
