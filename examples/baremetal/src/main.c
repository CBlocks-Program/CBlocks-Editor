#include <stdio.h>
#include <stdlib.h>

/* OS なし・libc なしの完全ベアメタル RISC-V 上で動く C プログラム */
int main(void) {
    printf("Hello from bare metal! (CBlocks)\n");

    int *buf = (int *)malloc(sizeof(int) * 4);
    for (int i = 0; i < 4; i++) {
        buf[i] = (i + 1) * 10;
        printf("buf[%d] = %d\n", i, buf[i]);
    }
    free(buf);

    printf("sizeof(void*) = %d, sizeof(long) = %d\n", (int)sizeof(void *), (int)sizeof(long));
    return 0;
}
