/**
 * CBlocks ビルドターゲット定義・制約情報・Makefile / CMake / linker.ld 生成
 * - Browser C / WASM (ブラウザ内完結・物理デバイス直接アクセス不可)
 * - Native C (Windows / Linux ネイティブビルド)
 * - Freestanding / Kernel (OS開発向け・libcなし)
 */

export const TARGET_DEFINITIONS = {
  wasm: {
    id: 'wasm',
    name: 'Browser C / WASM',
    abi: 'wasm32 ILP32 (char=1, int=4, long=4, double=8, ptr=4)',
    summary: 'ブラウザ内の Web Worker と WebAssembly ランタイムでコンパイル・実行します。外部ツール不要です。',
    available: [
      'C11 / C17 / C23 の基本構文・ポインタ・構造体・共用体・関数ポインタ',
      '複数ファイル (.c / .h) の #include / #define / #ifdef リンク',
      '仮想 stdio / stdlib (malloc/calloc/realloc/free追跡) / string / math',
      'Canvas 2D 画面描画・カスタムフォント・画像スタンプ',
      'Canvas フォーカス内の DOM マウス・キーボードイベント',
    ],
    limitations: [
      'OSのファイルシステム・ソケット・物理ハードウェアへの直接アクセス不可',
      'グローバルキーフックやブラウザ外マウス監視は不可',
      'x86/ARM ネイティブ inline assembly (__asm__) は実行不可（Raw C として保持）',
    ],
    inputBackend: 'ブラウザ DOM Pointer / Keyboard イベント (SharedArrayBuffer / Atomics)',
  },
  native: {
    id: 'native',
    name: 'Native C (Windows / Linux)',
    abi: 'プラットフォーム依存 (Windows LLP64: long=4, Linux LP64: long=8, ptr=8)',
    summary: 'GCC / Clang / MSVC とネイティブAPIを使って実行ファイル (.exe / ELF) をビルドするターゲットです。',
    available: [
      '完全な C 標準ライブラリ・OS API・ファイル/ネットワーク I/O',
      'ネイティブ inline assembly やコンパイラ固有拡張 (__attribute__)',
      'Windows Native: Win32 入力・ウィンドウAPI設計',
      'Linux Native: X11 / SDL2 入力・ウィンドウAPI設計',
      'GitHub Actions 連携による自動ネイティブビルド',
    ],
    limitations: [
      'ローカルに GCC/Clang/MSVC、または GitHub Actions の実行環境が必要',
      'ブラウザ単体ではネイティブバイナリの直接実行は行えません',
    ],
    inputBackend: 'Windows: Win32 Raw/Window Input API | Linux: SDL2 / X11 / evdev',
  },
  freestanding: {
    id: 'freestanding',
    name: 'Freestanding / Kernel',
    abi: 'ターゲットCPU/クロスコンパイラ依存 (-ffreestanding -nostdlib)',
    summary: 'OSカーネル・ブートローダ・ベアメタル組込み向けの独立ターゲットです。',
    available: [
      'libc に依存しない純粋な C コード・ポインタ・volatile・アラインメント',
      'リンカスクリプト (linker.ld) とクロスビルド Makefile テンプレート生成',
      'Raw C / インラインアセンブリの完全保持',
    ],
    limitations: [
      'stdio (printf) や stdlib (malloc/free) はOSなしでは利用不可',
      '画面描画・マウス・キーボードはドライバまたは MMIO 実装が必要',
      '実機/エミュレータ実行にはクロスコンパイラと QEMU 等が必要',
    ],
    inputBackend: '標準入力APIなし（割り込み / PS/2 / USB HID ドライバ実装が必要）',
  },
};

export function generateMakefile(project, extRegistry) {
  const cFiles = project.files.filter((f) => f.kind === 'c').map((f) => f.path);
  const stdFlag = `-std=${project.cStandard || 'c17'}`;
  const opt = project.buildConfig?.optLevel || '-O2';
  const warns = (project.buildConfig?.warnings || ['-Wall', '-Wextra']).join(' ');
  const extInfo = extRegistry ? extRegistry.getCompilerFlagsForProject(project) : { flags: [], libs: [] };
  const outName = project.buildConfig?.outputName || 'app';

  if (project.target === 'freestanding') {
    return `# CBlocks 自動生成 Makefile (Freestanding / Kernel)
CC ?= clang
LD ?= ld.lld
CFLAGS := ${stdFlag} ${opt} ${warns} -ffreestanding -nostdlib -fno-stack-protector -Iinclude
LDFLAGS := -T build/linker.ld
SRCS := ${cFiles.join(' ')}
OBJS := $(SRCS:.c=.o)

all: ${outName}.elf

${outName}.elf: $(OBJS) build/linker.ld
\t$(LD) $(LDFLAGS) -o $@ $(OBJS)

%.o: %.c
\t$(CC) $(CFLAGS) -c $< -o $@

clean:
\trm -f $(OBJS) ${outName}.elf
`;
  }

  const libs = extInfo.libs.map((l) => `-l${l}`).join(' ');
  return `# CBlocks 自動生成 Makefile (Native C)
CC ?= cc
CFLAGS := ${stdFlag} ${opt} ${warns} -Iinclude ${extInfo.flags.join(' ')}
LDFLAGS := ${libs}
SRCS := ${cFiles.join(' ')}
TARGET := ${outName}

all: $(TARGET)

$(TARGET): $(SRCS)
\t$(CC) $(CFLAGS) $(SRCS) -o $(TARGET) $(LDFLAGS)

clean:
\trm -f $(TARGET) $(TARGET).exe
`;
}

export function generateCMakeLists(project, extRegistry) {
  const cFiles = project.files.filter((f) => f.kind === 'c').map((f) => f.path);
  const stdNum = project.cStandard === 'c11' ? 11 : project.cStandard === 'c23' ? 23 : 17;
  const outName = project.buildConfig?.outputName || 'app';
  const extInfo = extRegistry ? extRegistry.getCompilerFlagsForProject(project) : { flags: [], libs: [] };
  return `cmake_minimum_required(VERSION 3.16)
project(${outName} C)

set(CMAKE_C_STANDARD ${stdNum})
set(CMAKE_C_STANDARD_REQUIRED ON)

add_executable(${outName}
${cFiles.map((f) => `    ${f}`).join('\n')}
)

target_include_directories(${outName} PRIVATE include)
${extInfo.flags.length ? `target_compile_options(${outName} PRIVATE ${extInfo.flags.join(' ')})` : ''}
${extInfo.libs.length ? `target_link_libraries(${outName} PRIVATE ${extInfo.libs.join(' ')})` : ''}
`;
}

export function generateLinkerScript() {
  return `/* CBlocks Freestanding / Kernel 基本リンカスクリプト */
ENTRY(kmain)

SECTIONS
{
    . = 1M;

    .text BLOCK(4K) : ALIGN(4K)
    {
        *(.multiboot)
        *(.text*)
    }

    .rodata BLOCK(4K) : ALIGN(4K)
    {
        *(.rodata*)
    }

    .data BLOCK(4K) : ALIGN(4K)
    {
        *(.data*)
    }

    .bss BLOCK(4K) : ALIGN(4K)
    {
        *(COMMON)
        *(.bss*)
    }
}
`;
}
