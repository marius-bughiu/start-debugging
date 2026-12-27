---
title: "jsonl-to-pdf で Claude Code の会話を PDF にエクスポートする"
description: "jsonl-to-pdf で Claude Code の JSONL ファイルを手元で PDF に変換します。架空のメッセージ 2 件を使い、マスキングの限界とテキストだけを抜き出せるかどうかの確認方法を紹介します。"
pubDate: 2026-04-29
tags:
  - "claude-code"
  - "ai-agents"
  - "cli"
  - "pdf"
lang: "ja"
translationOf: "2026/04/export-claude-code-conversations-to-pdf-with-jsonl-to-pdf"
translatedBy: "claude"
translationDate: 2026-04-29
---

`jsonl-to-pdf convert` は、ローカルに保存された Claude Code の会話を PDF に変換します。実際のセッションには、端末の出力やスクリーンショット、他の人の情報が含まれることがあります。完全なエクスポートは非公開で保管し、社内でも原本を読む権限のある人だけがアクセスできるようにしてください。**公開用の例には架空のセッションを使いましょう。**

## 2 件のメッセージで最初の PDF を作る

新しい空のフォルダーを作り、次の 2 行を `demo.jsonl` という名前で保存します。各 JSON オブジェクトは 1 行に収めてください。Claude Code の利用履歴は不要です。

```text
{"type":"user","sessionId":"demo","message":{"role":"user","content":"What changed?"}}
{"type":"assistant","sessionId":"demo","message":{"role":"assistant","content":"Only the heading."}}
```

そのフォルダーでコマンドを実行します。Node.js 18 以降と npm があり、CLI が未インストールの場合は、変換例の `jsonl-to-pdf` を `npx jsonl-to-pdf@1.0.3` に置き換えてください。初回は npm からパッケージがダウンロードされることがあります（[バージョン 1.0.3 のメタデータ](https://registry.npmjs.org/jsonl-to-pdf/1.0.3)）。**毎回、未使用の出力ファイル名を指定してください。** npm 版 1.0.3 は既存のファイルを上書きすることがあります。

```bash
jsonl-to-pdf convert demo.jsonl -o local.pdf
```

`local.pdf` を開くと、1 ページに「What changed?」と「Only the heading.」が表示されます。手元のファイルを非公開で変換するときは、`demo.jsonl` をそのパスに置き換え、別の出力ファイル名を指定します。

## Claude Code が会話を保存している場所

Claude Code は既定でセッションを `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl` に保存します。プロジェクトのフォルダー名ではパスの区切り文字が `-` に置き換わります。たとえば `/work/demo` は `-work-demo` になります。各行は 1 つの JSON オブジェクトで、セッションのメタデータが入ることもあります。

サブエージェントのセッションは、メインのファイルと同じ階層の `<session-id>/subagents/` に保存されることがあります。引数なしで `jsonl-to-pdf` を実行すると、ローカルのセッションを選ぶ画面が開きます。セッション名から生成されたファイル名だけで作業内容がわかる場合があります。`convert` に `-o` を付けて、内容を推測しにくい名前を指定しましょう。

セッションを探すときは `list`、スクリプトで一覧を扱うときは `list --json` を使います。いずれもローカルのパスが出力されることがあるので、公開ログには残さないでください。

```bash
jsonl-to-pdf list
jsonl-to-pdf list --json
```

## PDF に何が入るか

完全なエクスポートには、メッセージに加えて思考ブロック、ツールの引数と実行結果、画像、サブエージェントの会話が含まれることがあります。日本語の文字が正しく表示されない場合は、元の JSONL と照合してください。背景を暗くするには `--dark` を付けます。

```bash
jsonl-to-pdf convert demo.jsonl -o dark.pdf --dark
```

## サブエージェントをインラインに、または巻末付録に

既定では、サブエージェントの会話は起動元のツール呼び出しの近くに表示されます。先にメインの会話を読みたい場合は `appendix` を使います。どちらのレイアウトにも同じ非公開情報が含まれる可能性があります。今回の例はメッセージ 2 件だけなので、巻末に移す会話はありません。

```bash
jsonl-to-pdf convert demo.jsonl -o inline.pdf --subagents-mode inline
jsonl-to-pdf convert demo.jsonl -o appendix.pdf --subagents-mode appendix
```

npm 版 1.0.3 では `--no-subagents` や `--no-thinking` が無視されることがあります。子セッションを除外できるビルドでも、メインの会話にその出力が引用されている場合があります。

次の例は **ソースコード ac3d4df からビルドした CLI のみ** を対象としています。子セッションと思考ブロックを除外しますが、メインの会話のツール呼び出しや実行結果は残ることがあります。

```bash
jsonl-to-pdf convert demo.jsonl -o parent.pdf --no-subagents --no-thinking
```

## 短縮やマスキングをしても残る情報

`--compact` は思考ブロックを非表示にし、長いツールの入出力を短縮します。表示された行に非公開情報が残ることがあります。

`--redact` は認識できたパターンをマスクします。本文中の個人情報やパスを見落とすことがあります。画像、ツールの出力、子セッション、タイトル、PDF のプロパティ、ファイル名も確認してください。**どちらのローカルコピーも、これだけで安全に送付できるとは限りません。**

```bash
jsonl-to-pdf convert demo.jsonl -o compact.pdf --compact --redact
jsonl-to-pdf convert demo.jsonl -o masked.pdf --redact
```

## テキストだけを抜き出せるか確認する

[ソースコード ac3d4df からビルドした CLI](https://github.com/marius-bughiu/jsonl-to-pdf/blob/ac3d4df37fae73edc1001e8fddcbe167a2b75ef9/README.md#review-a-text-only-excerpt-before-sharing) は `review` に対応しています。npm 版 1.0.3 にはこのコマンドがありません。どちらも `1.0.3` と表示されるので、実際に使う CLI で次の 2 点を確認してください。

```bash
jsonl-to-pdf --help
jsonl-to-pdf review --help
```

1. 最初の出力で **COMMANDS** に `review` があることを確認します。
2. 次の出力で **USAGE** に `jsonl-to-pdf review` と表示され、`--output` に **(required)** と付いていることを確認します。

**どちらかの条件を満たさない場合は、ここで中止してください。** npm 版 1.0.3 では 2 番目のコマンドが正常終了しても、表示されるのは `convert` のヘルプです。完全なエクスポートで代用したり、`convert --review` を試したりしないでください。古いビルドでは未知のオプションが警告なしで無視されることがあります。

両方を確認できたら、`review` に新しい出力先を指定します。

```bash
jsonl-to-pdf review demo.jsonl --output excerpt.pdf
```

抜粋に残るのは、メインの会話のユーザーとアシスタントのテキストだけです。認識したパターンはマスクされ、ツールの呼び出しと結果、思考ブロック、画像、子セッション、元のメタデータは除外されます。本文には非公開ログの引用が残ることがあります。**共有の許可がある場合も、事前に全ページを読み、ファイル名と PDF のプロパティを確認してください。** このビルドでは日本語などの表示できない文字が `◊` に置き換わるので、原文と照合してください。

## 印刷と非公開での保管

印刷するには、保存した PDF をローカルのビューアーで開きます。npm 版 1.0.3 の `-o -` は PDF をディスクに保存し、そのパスを出力します。出力をプリンターに渡すとパスだけが送られます。

**CI での社内向け保管は任意です。** [Claude Code の定期実行タスク](/ja/2026/04/how-to-schedule-a-recurring-claude-code-task-that-triages-github-issues/) では自動アップロードを既定で無効にしておきます。実際の会話をアップロードする前に、許可の有無、成果物のダウンロード権限、ログの閲覧権限、それぞれの保存期間を確認してください。不明な点があれば手元で保管してください。

[CLAUDE.md のガイド](/ja/2026/04/how-to-write-a-claude-md-that-actually-changes-model-behaviour/) では、プロジェクトのルールを文書化する方法を説明しています。アクセス権と保存期間は保管先で設定してください。
