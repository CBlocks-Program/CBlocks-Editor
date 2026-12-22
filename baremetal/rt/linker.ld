OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY {
  RAM (rwx) : ORIGIN = 0x80000000, LENGTH = 128M
}

SECTIONS {
  .text : ALIGN(16) {
    *(.text.init)
    *(.text .text.*)
  } > RAM

  .rodata : ALIGN(16) { *(.rodata .rodata.*) *(.srodata .srodata.*) } > RAM
  .data   : ALIGN(16) {
    *(.data .data.*)
    __global_pointer$ = . + 0x800;
    *(.sdata .sdata.*)
  } > RAM

  .bss : ALIGN(16) {
    _bss_start = .;
    *(.sbss .sbss.*) *(.bss .bss.*) *(COMMON)
    . = ALIGN(16);
    _bss_end = .;
  } > RAM

  . = ALIGN(16);
  _stack_bottom = .;
  . += 256K;
  _stack_top = .;

  _heap_start = .;
  _heap_end = ORIGIN(RAM) + LENGTH(RAM);
}
