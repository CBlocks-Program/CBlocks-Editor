/* CBlocks bare-metal runtime (RISC-V 64, QEMU virt). OS・libc なしで動く最小ランタイム */
#include <stddef.h>
#include <stdint.h>
#include <stdarg.h>

#define UART0 ((volatile uint8_t *)0x10000000UL)
#define TEST_FINISHER ((volatile uint32_t *)0x100000UL)

extern char _heap_start[], _heap_end[];

int putchar(int c) {
    while (!(UART0[5] & 0x20)) { }
    UART0[0] = (uint8_t)c;
    return c;
}

int puts(const char *s) {
    while (*s) putchar(*s++);
    putchar('\n');
    return 0;
}

void *memcpy(void *d, const void *s, size_t n) {
    uint8_t *dp = d; const uint8_t *sp = s;
    while (n--) *dp++ = *sp++;
    return d;
}
void *memmove(void *d, const void *s, size_t n) {
    uint8_t *dp = d; const uint8_t *sp = s;
    if (dp < sp) { while (n--) *dp++ = *sp++; }
    else { dp += n; sp += n; while (n--) *--dp = *--sp; }
    return d;
}
void *memset(void *d, int c, size_t n) {
    uint8_t *dp = d;
    while (n--) *dp++ = (uint8_t)c;
    return d;
}
int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *x = a, *y = b;
    for (; n; n--, x++, y++) if (*x != *y) return *x - *y;
    return 0;
}
size_t strlen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
int strcmp(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return (unsigned char)*a - (unsigned char)*b;
}
char *strcpy(char *d, const char *s) { char *r = d; while ((*d++ = *s++)) { } return r; }

/* 簡易ヒープ: バンプ確保（直前ブロックだけ free で巻き戻せる） */
typedef struct { size_t size; } hdr_t;
static char *heap_cur;
static char *last_block;

void *malloc(size_t n) {
    if (!heap_cur) heap_cur = _heap_start;
    n = (n + 15) & ~(size_t)15;
    if (heap_cur + sizeof(hdr_t) + 16 + n > _heap_end) return 0;
    hdr_t *h = (hdr_t *)heap_cur;
    h->size = n;
    last_block = heap_cur;
    heap_cur += 16 + n;
    return (char *)h + 16;
}
void free(void *p) {
    if (!p) return;
    char *blk = (char *)p - 16;
    if (blk == last_block) { heap_cur = blk; last_block = 0; }
}
void *calloc(size_t a, size_t b) {
    void *p = malloc(a * b);
    if (p) memset(p, 0, a * b);
    return p;
}
void *realloc(void *p, size_t n) {
    if (!p) return malloc(n);
    size_t old = ((hdr_t *)((char *)p - 16))->size;
    if (n <= old) return p;
    void *q = malloc(n);
    if (q) { memcpy(q, p, old); free(p); }
    return q;
}

void exit(int code) {
    *TEST_FINISHER = code == 0 ? 0x5555u : (((uint32_t)code << 16) | 0x3333u);
    for (;;) { __asm__ volatile("wfi"); }
}

static void put_num(unsigned long long v, unsigned base, int neg, int width, char pad) {
    char buf[32]; int i = 0;
    if (v == 0) buf[i++] = '0';
    while (v) { buf[i++] = "0123456789abcdef"[v % base]; v /= base; }
    if (neg) buf[i++] = '-';
    while (i < width) buf[i++] = pad;
    while (i) putchar(buf[--i]);
}

int vprintf(const char *f, va_list ap) {
    for (; *f; f++) {
        if (*f != '%') { putchar(*f); continue; }
        f++;
        char pad = ' '; int width = 0, lng = 0;
        if (*f == '0') { pad = '0'; f++; }
        while (*f >= '0' && *f <= '9') width = width * 10 + (*f++ - '0');
        while (*f == 'l') { lng++; f++; }
        switch (*f) {
        case 'd': case 'i': {
            long long v = lng ? (lng > 1 ? va_arg(ap, long long) : va_arg(ap, long)) : va_arg(ap, int);
            put_num(v < 0 ? (unsigned long long)-v : (unsigned long long)v, 10, v < 0, width, pad); break; }
        case 'u': put_num(lng ? va_arg(ap, unsigned long long) : va_arg(ap, unsigned), 10, 0, width, pad); break;
        case 'x': put_num(lng ? va_arg(ap, unsigned long long) : va_arg(ap, unsigned), 16, 0, width, pad); break;
        case 'p': putchar('0'); putchar('x'); put_num((unsigned long long)va_arg(ap, void *), 16, 0, width, pad); break;
        case 's': { const char *s = va_arg(ap, const char *); if (!s) s = "(null)"; while (*s) putchar(*s++); break; }
        case 'c': putchar(va_arg(ap, int)); break;
        case '%': putchar('%'); break;
        default: putchar('%'); putchar(*f); break;
        }
    }
    return 0;
}

int printf(const char *f, ...) {
    va_list ap; va_start(ap, f);
    int r = vprintf(f, ap);
    va_end(ap);
    return r;
}
