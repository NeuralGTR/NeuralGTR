<h1 align="center">NeuralGTR</h1>

<p align="center">
  <b>チャットし、コードを書き、ウェブを検索し、あなたの代わりにコンピューターを操作する、オープンソースの AI アプリです。</b><br>
  デスクでコーディングのタスクを始めて、スマートフォンから進み具合を見て承認できます。
</p>

<p align="center">
  <a href="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/NeuralGTR/NeuralGTR/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.ja.md">日本語</a> · <a href="README.zh-Hans.md">简体中文</a></p>

<p align="center">
  <a href="https://neuralgtr.com/download">ダウンロード</a> ·
  <a href="#機能">機能</a> ·
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="docs/README.md">ドキュメント</a> ·
  <a href="CONTRIBUTING.md">コントリビュート</a>
</p>

<p align="center">
  <img alt="NeuralGTR Desktop の使用例：このコンピューター上のモデルが作ったグラフ、モデルピッカー、出典付きのウェブ検索の回答、失敗していた 2 つのテストを直す Code、設定 → モデル" src="docs/images/demo.gif" width="100%">
</p>

**NeuralGTR** はどんなモデルでも使えます：自分のコンピューターで動くモデル、プロバイダーの自分のキーや OpenAI 互換の任意のサーバー、
またはホスト型モデル。無料で、最初からプライベートで、アカウントは不要です。
→ [プロダクトの方向性](docs/product/direction.md)

## 機能

| | |
| --- | --- |
| **どのモデルでも** | llama.cpp によるローカルモデル、Mac では MLX も（Hugging Face 上のあらゆる GGUF をコンピューターに合ったサイズで、または Ollama や LM Studio にすでにあるもの。使うときに読み込まれ、ローカル API でエディターからも使えます。画像の読み取り、読み上げ、文字起こしに対応し、指示やアダプターを加えた自分版も作れます。`ngtr launch` で Claude Code、Codex などのコーディングツールをそれらのモデルで起動できます。アプリのないサーバーでは `ngtr models serve` か Docker イメージで動きます）、自分のキー（OpenAI、Anthropic、Gemini、OpenRouter ほか 40 以上）、または OpenAI 互換の任意のサーバー。→ [ローカルモデル](docs/product/local-models.md) · [プロバイダー](docs/product/providers.md) |
| **チャット** | 出典付きのウェブ検索、ファイルやフォルダーの添付、独自のファイル・指示・メモリーを持つプロジェクト（Code のフォルダーと連携）、自分のドキュメントのナレッジベース、モデルのプリセット、チャットをまたぐメモリー、回答の中のグラフや表、ボイスモード、スキル。→ [ウェブアプリ](docs/product/web.md) · [検索](docs/product/search.md) · [メモリー](docs/product/memory.md) |
| **NeuralGTR Code** | コンピューター上のフォルダーで働くコーディングエージェント：最初からプロジェクトの地図と、そのテストやビルドのコマンドを把握し、サンドボックス内のコマンド、差分と git（blame、コンフリクト、プルリクエストと CI のための `gh`。履歴の書き換えは必ず確認）、プランモード、サブエージェント、MCP、npm や Git からのプラグイン、本物のターミナル、ファイルの `@` メンション。`ngtr` としてターミナル、Zed や JetBrains の中、ブラウザー（`ngtr serve`）、SSH や WSL 上のプロジェクトでも使えます。→ [Code](docs/product/code.md) |
| **コネクター** | Notion、Linear、GitHub、Sentry ほか 40 以上のアプリをワンクリックで、または任意の MCP サーバー。Claude などの AI アプリ向けの MCP サーバーとしての NeuralGTR も（`ngtr mcp serve`）。→ [コネクター](docs/product/connectors.md) |
| **デスクトップアプリ** | macOS、Windows、Linux。ローカルモデル、コンピューターアクセス、画面操作（バックグラウンドで 1 つのアプリ、または画面全体）を備えています。エージェントと共有できる内蔵ブラウザー、セッションのタブとウィンドウ、ファイルのプレビュー、テーマ、変更できるショートカットも備えています。Rust で書かれたネイティブアプリです。 → [ダウンロード](https://neuralgtr.com/download) · [デスクトップ](docs/product/desktop-core.md) |
| **ほかの場所でも** | インストールできるウェブアプリ、Chrome 拡張機能、VS Code、デスクトップとペアリングしたスマートフォン：Code を見守ったり、コンピューターのローカルモデルとチャットしたり（Local Anywhere）、友だちやチームを 1 日の上限付きで招待したりできます。→ [拡張機能](docs/product/browser-extension.md) · [VS Code](docs/product/vscode.md) · [スマートフォン](docs/product/phone.md) · [Local Anywhere](docs/product/local-anywhere.md) |
| **アカウント（任意）** | パスキー、Google でのサインイン、デバイス間の暗号化された同期、共有チャットと Code セッションのリンク、ほかのアカウントと共有するモデル（自分のサーバーやキーを、1 人あたりの 1 日の上限付きで）、予約チャット、メールでのパスワード再設定とセキュリティ通知。→ [アカウント](docs/product/accounts.md) · [同期](docs/product/sync.md) · [メール](docs/product/mail.md) |
| **ホスティング** | スタック全体を Modal で、使われていないときはゼロまで縮小する GPU とともに。独自のホストで動く管理コンソールと、自前の利用統計。→ [ホスティング](docs/operations/hosting.md) · [管理](docs/product/admin.md) · [利用統計](docs/product/analytics.md) |

## クイックスタート

macOS、Windows、Linux 向けの **[デスクトップアプリをダウンロード](https://neuralgtr.com/download)** する（[以前のアプリをお使いの方はこちら](https://docs.neuralgtr.com/moving)）か、ブラウザで
[neuralgtr.com/app](https://neuralgtr.com/app) から NeuralGTR を使えます。

ソースから動かすには Node.js が必要です。そのあと **設定 → モデル** でモデルを追加します：自分の API キー、または Ollama や
LM Studio などのローカルサーバーです（[自分のモデルを使う](docs/product/providers.md)）。デスクトップアプリは設定なしでローカルモデルを動かし、ウェブを検索できます。

```bash
cd web && npm install && npm run dev   # the app at http://localhost:3000/app
```

`ngtr`（ターミナルで使う NeuralGTR Code とチャット。`ngtr login` で自分のアカウントに、`ngtr models add` で自分のモデルを追加）は npm または Homebrew からインストールできます
（[ngtr](docs/product/code.md#ngtr)）：

```bash
npm install -g @neuralgtr/ngtr
brew install neuralgtr/tap/ngtr
```

<details>
<summary><b>デスクトップアプリ、拡張機能、その他のコマンド</b></summary>

```bash
(cd web && npm install) && (cd desktop && npm install && npm run web && npm run build)   # NeuralGTR Desktop（Rust も必要）。まずウィンドウの裏で動く部分
cd app && cargo run --release -p ngtr-native -- --node "$(command -v node)" --app-host "$PWD/../desktop/dist/app-host.js" --data "$HOME/ngtr-native"   # 次にアプリ
cd desktop && npm run cli && node build/cli/ngtr.cjs    # ngtr in a terminal
cd extension && npm install && npm run build            # Chrome extension: load extension/dist unpacked
cd vscode && npm ci && npm run build                    # VS Code extension
```

すべてのコマンドとその役割：[AGENTS.md](AGENTS.md#commands)。任意のサービス（ウェブ検索、
ドキュメント検索、音声）：[ウェブアプリ](docs/product/web.md)。
</details>

## ドキュメント

| | |
| --- | --- |
| **[アプリ](docs/README.md#the-app)** | ウェブアプリ、デスクトップ、プロバイダー、検索、メモリー、アカウント、同期、拡張機能 |
| **[運用](docs/README.md#operations)** | ホスティング、サービス、セキュリティ |
| **[プロジェクト](docs/README.md#project)** | 決定事項、ロードマップ |

## コントリビュート

[CONTRIBUTING.md](CONTRIBUTING.md) を見てください。バグ修正と、[`help wanted`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) ラベルの付いた issue が
いちばん歓迎されます（まずは [`good first issue`](https://github.com/NeuralGTR/NeuralGTR/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) から）。
それ以外の大きな作業は、先に相談してください。コントリビューターは最初のプルリクエストで一度だけ
[コントリビューターライセンス契約](CLA.md) に署名します。セキュリティの問題は非公開で報告してください：[SECURITY.md](SECURITY.md)。

### コントリビューター

NeuralGTR をより良くしてくれたすべての方に感謝します。 → [すべてのコントリビューター](https://neuralgtr.com/contributors)

<a href="https://github.com/NeuralGTR/NeuralGTR/graphs/contributors">
  <img alt="NeuralGTR に貢献した人々" src="https://contrib.rocks/image?repo=NeuralGTR/NeuralGTR&max=100&columns=12">
</a>

<p align="center">
  <a href="https://discord.gg/GC95BDGfcW" title="Discord"><img alt="Discord" src="https://img.shields.io/badge/-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  <a href="https://x.com/neuralgtr" title="X"><img alt="X" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=x&logoColor=white"></a>
  <a href="https://www.instagram.com/neuralgtr" title="Instagram"><img alt="Instagram" src="https://img.shields.io/badge/-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
  <a href="https://www.tiktok.com/@neuralgtr_" title="TikTok"><img alt="TikTok" src="https://img.shields.io/badge/-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>
  <a href="https://www.youtube.com/@neuralgtr" title="YouTube"><img alt="YouTube" src="https://img.shields.io/badge/-FF0000?style=for-the-badge&logo=youtube&logoColor=white"></a>
</p>

## ライセンス

Copyright (c) 2026 Cemal Shabinas. [GNU AGPL v3.0](LICENSE)（`AGPL-3.0-only`）。NeuralGTR の名前とロゴは
ライセンスの対象外です：フォークは独自の名前でなら歓迎します（[商標ポリシー](TRADEMARKS.md)）。
