---
title: ngtr と VS Code
description: ngtr でターミナルからチャットやコーディングを行い、アカウントにサインインし、自分のモデルを追加して、VS Code、Cursor、VSCodium の隣で開けます。
section: apps
order: 30
reviewed: 2026-12-07
sources: docs/product/code.md#ngtr, docs/product/vscode.md
translated: 0d85195359362342
---

`ngtr` はターミナルで使う [NeuralGTR Code](/code) です。デスクトップアプリと同じエージェント、ツール、安全ルールが、起動したフォルダーで動きます。`ngtr chat` で普通のチャットもできます。VS Code 拡張機能は、エディターの隣で `ngtr` を開きます。

## 入手方法

`ngtr` はデスクトップアプリに付属しているほか、`npm install -g @neuralgtr/ngtr` または `brew install neuralgtr/tap/ngtr` で単体でもインストールできます。Node.js 22 以降が必要です。VS Code 拡張機能は近日公開予定です。それまでは、開発者は[ソースコード](https://github.com/NeuralGTR/NeuralGTR)からビルドできます。

## ngtr を使う

```bash
ngtr                                 # このフォルダーでエージェントと話す
ngtr -p "fix the failing test"       # 1 つのタスク。返信を表示して終了
ngtr -c                              # このフォルダーの前回のセッションを続ける
ngtr stats                           # このフォルダーのセッション、トークン、費用
ngtr chat                            # モデルとの普通のチャット（1 つの質問なら ngtr chat -p "…"）
git diff | ngtr chat "review this"   # パイプの入力は質問と一緒に送られる
```

## アカウントと自分のモデル

最初は、`ngtr` はブラウザアプリと同じく、ゲストとして neuralgtr.com を使います。`ngtr login` でブラウザからアカウントにサインインすると、アカウントのモデル、キー、利用枠を使うようになります。`ngtr logout` でサインアウトします。そのセッションはチャットとコーディングはできますが、アカウントを変更することはできません。

`ngtr models add` で自分のモデルを追加します。`ngtr` はコンピューターから直接それらを呼び出すので、キーがコンピューターから出ることはなく、コンピューター上のモデルサーバーも使えます。

```bash
ngtr models add anthropic                         # キーを表示せずに尋ねる
ngtr models add http://127.0.0.1:11434/v1 --name ollama
ngtr models                                       # ngtr が使えるすべてのモデル
```

便利なオプション：

| オプション | 内容 |
| --- | --- |
| `--model <id>` | 使うモデル。 |
| `--mode <mode>` | `ask`（既定）、`auto-edit`、`full-auto`、`plan`。[権限とサンドボックス](/code-permissions)をご覧ください。 |
| `--sandbox` | コマンドをサンドボックスで実行する。 |
| `--server <url>` | 自分でホストしているものなど、別の NeuralGTR サーバー。 |
| `--standalone` | NeuralGTR サーバーなし：環境変数にあるプロバイダーのキーを使う。 |
| `--file <path>` | 最初のメッセージにファイルを添付する。 |
| `--language <id>` | 今回の実行での `ngtr` の表示言語。`ngtr` の中で `/language` を使うと、選んだ言語が保存される。 |

`ngtr -p "…" --output-format json` は、最後に 1 つの JSON 結果を出力します。スクリプトや CI 向けです。

## VS Code で

**Cmd+Alt+G**（Windows と Linux では **Ctrl+Alt+G**）を押すか、コマンドパレットから **NeuralGTR: Open ngtr with this file** を実行します。`ngtr` がエディターの隣のターミナルで、プロジェクトのフォルダーを開いた状態で起動し、開いているファイルや選択した行がすでにメッセージ欄に入っています。

VS Code 1.146 以降が必要です。Cursor、VSCodium、Windsurf など VS Code ベースのエディターでも同じように動きます。
