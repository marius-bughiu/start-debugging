---
title: "解決: MSB3027 Could not copy X to Y. Exceeded retry count of 10. Failed"
description: "MSB3027 は MSBuild がファイルのコピーを再試行して上限に達したときのエラーです。パスと OS のメッセージを照合し、ファイルの使用状況や書き込み権限を確認します。"
pubDate: 2026-05-11
updatedDate: 2026-12-28
template: error-page
tags:
  - "errors"
  - "csharp"
  - "dotnet"
  - "dotnet-11"
  - "msbuild"
  - "csproj"
lang: "ja"
translationOf: "2026/05/fix-msbuild-msb3027-could-not-copy-exceeded-retry-count"
translatedBy: "claude"
translationDate: 2026-05-11
---

MSB3027 は、MSBuild がファイルのコピーを上限まで再試行しても失敗したことを示します。まずビルドログで**コピー元とコピー先のパス、OS のエラーメッセージ**を確認します。`out` が既に存在するというメッセージなら、ディレクトリのはずの場所に同名のファイルがないか調べます。その場合は出力パスの修正だけで解決することがあります。

## どのメッセージに原因が書かれているか

並列ビルドでは別のコピー処理のメッセージが混在することがあります。プロジェクトと両方のパスが一致する行を探します。

- [MSB3026](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3026) は、次の再試行の番号と待ち時間を知らせる警告です。この時点ではコピーが成功するかどうかは分かりません。
- [MSB3027](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3027) は、最後の再試行も失敗したことを示します。`Exceeded retry count of 10` なら、そのファイルについて最初の 1 回と再試行 10 回の計 11 回試したことになります。
- [MSB3021](https://learn.microsoft.com/en-us/visualstudio/msbuild/errors/msb3021) はコピーの失敗を示し、通常は OS のエラーメッセージも含みます。現行の SDK でも単独で表示されることがあります。

## 再ビルドの前に何を確認するか

- **Windows でファイルが使用中の場合。** メッセージにプロセス名があれば、エラー発生時の PID とファイルのフルパスを照合します。[Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer) では、開いているハンドルと読み込み済みの DLL をファイル名で検索できます。検索にヒットしただけでは、そのプロセスが書き込みを妨げたとは断定できません。自分のデバッグセッションなら正常に終了するのを待ちます。見覚えのないプロセスやハンドルは操作しないでください。
- **パスが既に存在する場合や見つからない場合。** コピー元のファイルが存在し、コピー先のファイル名より前のパスのうち、既に存在する部分がすべてディレクトリかどうか確認します。同名のファイルがあれば出力パスを修正します。二つのビルドが同じフルパスに書き込む場合は、出力先を分けるか、書き込みが重ならないように手順の順序を決めます。
- **アクセスが拒否された場合。** ビルド用アカウントにコピー元の読み取り権限とコピー先の書き込み権限があるか、ファイルに読み取り専用属性が付いていないかを確認します。書き込みが許可された出力先を選びます。セキュリティ製品の関与が疑われる場合は、そのイベント記録とエラーの時刻、パスを照合します。保護は有効なままにし、必要に応じて管理者に相談してください。
- **ディスクの空き容量が足りない場合や共有フォルダーに接続できない場合。** コピー先の空き容量とクォータ、またはビルド用アカウントから共有フォルダーへの接続を確認します。接続を復旧するか、十分な空き容量のある出力先を選びます。

該当するプロジェクトを再ビルドし、想定したパスにファイルがあることを確認します。ビルドは成功しても発行したアプリでアセンブリが見つからない場合は、[発行先のフォルダーと依存関係の一覧を確認してください](/ja/2026/05/fix-could-not-load-file-or-assembly-in-published-app/)。

## MSBuild は何回コピーを試みるか

再試行できるエラーの場合、[`Copy` のループ](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L991-L1115)がコピーを試みる回数はファイルごとに最大 `1 + Retries` 回です。`RetryDelayMilliseconds` は各再試行の前に待つ時間を指定します。1,000 ミリ秒の待機が 10 回なら、待ち時間だけで約 10 秒です。さらに入出力の時間がかかるため、ビルド全体の所要時間はこれを超えることがあります。エラーによっては再試行せずに失敗します。

[タスクのリファレンス](https://learn.microsoft.com/en-us/visualstudio/msbuild/copy-task)では `Retries` の既定値は 0 ですが、[MSBuild のソースコード](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Copy.cs#L114-L130)では初期値が 10、待ち時間が 1,000 ミリ秒です。macOS arm64 上で .NET SDK 10.0.301、10.0.302、10.0.403、11.0.100 を使って検証しました。両パラメーターを省略して `Copy` を直接呼び出した場合も、SDK 形式のプロジェクトで `CopyToOutputDirectory="Always"` を指定した場合も、ログには待ち時間 1,000 ミリ秒の再試行が 10 回記録されました。

`Copy` を呼び出すターゲットを確認してください。[SDK の出力ファイルをコピーするターゲット](https://github.com/dotnet/msbuild/blob/a7b6af355f101427db71fe56264a6663444654b2/src/Tasks/Microsoft.Common.CurrentVersion.targets#L5516-L5533)は `CopyRetryCount` と `CopyRetryDelayMilliseconds` をタスクに渡します。検証用プロジェクトでは両プロパティの評価結果は空文字列でした。独自のターゲットではこれらを使わないこともあります。一時的な障害と確認できた場合に限り、少ない回数を上限として明示します。リポジトリ全体で上限を引き上げると、書き込みの競合を見逃すおそれがあります。

## ファイルをロックせずに再現する方法

新しい一時ディレクトリに `input.txt` と `out` という通常のテキストファイルを作成します。`out` に拡張子は付けません。同じ場所に次の内容を `Copy.proj` として保存します。

```xml
<Project>
  <Target Name="Probe">
    <Copy SourceFiles="input.txt" DestinationFiles="out/result.txt"
          Retries="$(CopyRetryCount)"
          RetryDelayMilliseconds="$(CopyRetryDelayMilliseconds)" />
  </Target>
</Project>
```

テスト用ディレクトリで次のコマンドを実行します。このコピーでは初回を含めて最大 3 回試行し、設定上の待ち時間は合計で最大 200 ミリ秒です。

```text
dotnet msbuild Copy.proj -nologo -p:CopyRetryCount=2 -p:CopyRetryDelayMilliseconds=100
```

検証した SDK では、MSB3026 が 1 回目と 2 回目の再試行をそれぞれ 100 ミリ秒の待ち時間とともに通知し、続いて MSB3027 と MSB3021 が出ました。最後のメッセージの `The file '…/out' already exists` が手掛かりです。`CopyRetryCount=0` にすると、試行は初回だけで、MSB3021 だけが出ました。

この例では `DestinationFiles="out/result.txt"` をそのまま使ってください。代わりに `DestinationFolder="out"` と指定すると、`Copy` はコピー先ディレクトリのパスにファイルがあることを検出し、再試行回数を 2 に設定していてもすぐに MSB3021 を出しました。

テスト用の `out` ファイルだけを `note.txt` に改名し、元のコマンドをもう一度実行します。今度はコピーが成功し、`out/result.txt` の内容が `input.txt` と一致します。
