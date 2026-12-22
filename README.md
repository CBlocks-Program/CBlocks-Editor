# CBlocks Editor

**Simple Interface. Full C Power.** — 日本語ブロックで本物のC言語を書ける統合開発環境。

## 起動

```
python tools/serve.py --port 8765
```

`http://127.0.0.1:8765/` を開きます（ゼロ依存・`npm install` 不要）。テストは `node --test tests/*.test.js`。

## GitHub Actions ビルドバックエンド

`.github/workflows/cblocks-build.yml` を `workflow_dispatch` で実行します。

| target | 内容 |
|---|---|
| `wasm-emscripten` | Emscripten (clang) で WebAssembly 化し Node で実行 |
| `wasm-clang-wasi` | wasi-sdk の clang (`wasm32-wasi`) + wasmtime |
| `linux-gcc` / `windows-mingw` | ネイティブビルド |
| `baremetal-riscv64` | OS・libc なしの freestanding C を RISC-V 64bit (QEMU `virt`) 上で実行 |

ベアメタル用の最小ランタイムは `baremetal/rt/`（`crt0.S`, `linker.ld`, `rt.c`, 最小 `stdio/stdlib/string`）にあります。
`project_dir` に CBlocks の ZIP 構造（`src/*.c`, `include/*.h`）を指定してください。
