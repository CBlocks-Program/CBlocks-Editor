#ifndef CBLOCKS_BM_STDLIB_H
#define CBLOCKS_BM_STDLIB_H
#include <stddef.h>
#ifndef NULL
#define NULL ((void *)0)
#endif
void *malloc(size_t n);
void *calloc(size_t a, size_t b);
void *realloc(void *p, size_t n);
void free(void *p);
void exit(int code) __attribute__((noreturn));
static inline int abs(int v) { return v < 0 ? -v : v; }
#endif
