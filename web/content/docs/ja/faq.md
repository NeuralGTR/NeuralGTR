---
title: よくある質問
description: NeuralGTR についてよくある質問への回答：料金、アカウント、プライバシー、使えるモデル、自分で動かす方法。
section: help
order: 10
reviewed: 2026-11-30
sources: docs/product/direction.md, docs/product/providers.md, docs/product/accounts.md
translated: 0f097fda18606b93
---

## NeuralGTR は無料ですか？

はい。有料プランはありません。ホスティングを手頃な費用に保つため、ホスト型モデルには利用枠があります。ローカルモデルと自分のプロバイダーキーには利用枠はありません。自分のキーを使う場合、料金はプロバイダーに直接支払います。

## アカウントは必要ですか？

いいえ。ゲストもチャットでき、チャットはそのブラウザに残ります。アカウントがあると、同期、共有、予約チャットが使えます（[アカウントと同期](/accounts-and-sync)）。

## 私のチャットで学習しますか？

いいえ。あなたのチャットで学習することはなく、メッセージの本文はサーバーのログに書き込まれません（[プライバシー](/privacy)）。

## 私のチャットを読めますか？

同期したデータはあなた専用のキーで暗号化されますが、これはサーバー側の暗号化です：私たちのサーバーはデータをあなたに返すために復号でき、ホスト型モデルに渡す間は各メッセージを目にします。どのサーバーも見ないチャットにしたいなら、プライベートチャットで [ローカルモデル](/local-models) を使ってください。

## どのモデルを使えますか？

自分のコンピューターで動くモデル、OpenAI、Anthropic、Gemini、DeepSeek、xAI、Mistral、Groq、OpenRouter などの自分のキー、OpenAI 互換の任意のサーバー、そして私たちがホストするオープンモデルです（[モデルの選び方](/choosing-a-model)）。

## オフラインで使えますか？

デスクトップアプリでローカルモデルを使えば、使えます。ウェブ検索とホスト型モデルにはインターネットが必要です。

## オープンソースですか？

はい。GNU AGPL v3.0 のもとで公開しています。コードは [GitHub](https://github.com/NeuralGTR/NeuralGTR) にあります。

## 自分でホストできますか？

はい。モデルも含めて、アプリ全体をセルフホストできます。動かし方は [ソースコード](https://github.com/NeuralGTR/NeuralGTR) を見てください。

## 質問はどこでできますか？

GitHub の [Discussions](https://github.com/NeuralGTR/NeuralGTR/discussions) で：質問は **Q&A**、提案は **Ideas** へ。すでに誰かが尋ねているかもしれないので、まずそこで検索してください。

## 問題はどこに報告すればいいですか？

[GitHub](https://github.com/NeuralGTR/NeuralGTR/issues) で issue を作成してください。セキュリティの問題は、リポジトリのセキュリティポリシーに従って非公開で報告してください。添付できるバグレポートについては [トラブルシューティング](/troubleshooting) を見てください。
