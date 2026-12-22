/**
 * CBlocks GitHub Actions 連携モジュール（任意機能）
 * - 通常の編集・ブラウザ内コンパイル・実行は GitHub なしで完全に動作します。
 * - 認証トークン (PAT) をブラウザ内 localStorage やソースに保存・埋め込むことは絶対に行いません。
 *   (実行時メモリ上のみで使用し、最小権限 actions:write のみ推奨)
 */

export function generateGitHubWorkflowYaml(project) {
  const stdFlag = `-std=${project.cStandard || 'c17'}`;
  const cFiles = project.files.filter((f) => f.kind === 'c').map((f) => f.path).join(' ');
  const outName = project.buildConfig?.outputName || 'app';

  return `name: CBlocks Native Build

on:
  workflow_dispatch:
  push:
    branches: [ "${project.buildConfig?.githubBranch || 'main'}" ]

permissions:
  contents: read

jobs:
  build-linux:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Compile with GCC (${project.cStandard.toUpperCase()})
        run: |
          mkdir -p dist
          gcc ${stdFlag} -O2 -Wall -Wextra -Iinclude ${cFiles} -o dist/${outName}-linux -lm
      - uses: actions/upload-artifact@v4
        with:
          name: ${outName}-linux
          path: dist/${outName}-linux

  build-windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - name: Compile with MinGW GCC (${project.cStandard.toUpperCase()})
        shell: pwsh
        run: |
          New-Item -ItemType Directory -Force -Path dist | Out-Null
          gcc ${stdFlag} -O2 -Wall -Wextra -Iinclude ${cFiles} -o dist/${outName}.exe -lm
      - uses: actions/upload-artifact@v4
        with:
          name: ${outName}-windows
          path: dist/${outName}.exe
`;
}

/**
 * セッション限定のトークンで GitHub Actions workflow_dispatch を起動（トークンは永続化しない）
 */
export async function triggerGitHubWorkflow({ repo, branch = 'main', workflowFile = 'cblocks-build.yml', sessionToken }) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('リポジトリ名は owner/repo 形式で入力してください。');
  }
  if (!sessionToken || !sessionToken.trim()) {
    throw new Error('GitHub トークンは保存されません。実行時のみ入力してください。');
  }
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${sessionToken.trim()}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({ ref: branch }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub Actions 起動失敗 (${res.status}): ${errText.slice(0, 200)}`);
  }
  return { ok: true, status: res.status };
}
