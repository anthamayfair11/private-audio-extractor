# どこにも送らない動画音声抽出ツール（private-audio-extractor）

動画ファイルから音声トラックを抽出し、音声ファイルとして手元に保存できる静的Webアプリです。
変換はすべてブラウザ内（ffmpeg.wasm）で行われ、動画ファイルは外部サーバーに一切送信されません。

## なぜ作ったか

動画から音声だけを取り出したい場面は地味にあります（インタビュー音源だけ抜き出す、BGMだけ残す等）。
オンラインの変換サービスは数多くありますが、その多くは動画ファイルを業者のサーバーへ送信します。
仕事の素材や人が映った動画だと、アップロードボタンを押す指が止まる——そこを解決したくて作りました。

このツールの違いは「どこで動くか」だけです。オンラインサービスは業者のサーバーで、
このツールはあなたの端末（ブラウザ内）で、同じ FFmpeg が動いています。性能は変わりません。
変わるのは、動画が見知らぬ誰かのディスクに保存されるか、手元から一歩も動かないか。
「プライバシーに配慮」という約束ではなく、そもそも動画を外に送る経路が存在しないという構造の話です。

このツールに無いもの：インストール／アカウント登録／広告／課金／サーバーへのアップロード。

苦手なことも正直に：初回のみ約30MB（FFmpeg本体）をダウンロードします（2回目以降はキャッシュで即起動）。
巨大な動画（数GB級）はブラウザのメモリを使い切ってクラッシュすることがあり、
形式によっては変換できずエラーを返す場合もあります。そうした場面では専用ソフトをお使いください。

## 使い方

1. ページを開く（初回のみ約30MBの変換エンジンを読み込みます。2回目以降はブラウザキャッシュから即時）。
2. 動画ファイルをドラッグ&ドロップ、またはクリックして選択。
3. 出力形式（M4A / MP3 / WAV）を選ぶ。
4. 「変換する」を押す。
5. 完了したら「保存する」を押して音声ファイルを保存。

## 出力形式

| 形式 | 内容 | 用途 |
|------|------|------|
| **M4A**（推奨・既定） | 音声がAACならコピー（無劣化・最速）、それ以外はAAC 192kbpsで再エンコード | 汎用・小サイズ |
| **MP3** | MP3 192kbps（44.1kHz / ステレオ） | 互換性最優先 |
| **WAV** | PCM 16bit / 44.1kHz / ステレオ | 編集・音声処理用 |

## 対応形式（入力）

MP4, M4V, MOV, MKV, WebM, AVI, FLV, 3GP, TS, MTS, M2TS, MPG, MPEG, WMV など。
「受け取って変換を試みる」方針です。処理できない場合はエラーで通知します。

## 動作環境

- モダンブラウザ（Chrome / Firefox / Safari / Edge の最新版）
- `SharedArrayBuffer` を使うため、サーバーが以下のヘッダを返す必要があります（`.htaccess` で設定済み）:
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Embedder-Policy: require-corp`
- メモリ消費は動画サイズの数倍になります（目安として2〜3GB程度まで／端末のメモリ次第）。

## プライバシー

- 動画ファイルは端末内だけで処理され、サーバーには送信されません。
- 外部CDN（npm/unpkg等）への通信は発生しません。すべて同一オリジンから配信されます。

## ファイル構成

```
private-audio-extractor/
├── index.html        # UI
├── about.html        # このアプリについて（プライバシー・免責・ライセンス）
├── style.css         # スタイル
├── app.js            # ロジック（ffmpeg.wasm 制御）
├── .htaccess         # COOP/COEP・MIME 設定（必須）
├── LICENSE           # 本ツール自作部分のライセンス（MIT）
├── README.md
└── vendor/
    ├── ffmpeg/       # @ffmpeg/ffmpeg 0.12.10 (ESM) ＋ LICENSE.txt (LGPLv2.1)
    ├── util/         # @ffmpeg/util 0.12.1 (ESM)
    └── core/         # @ffmpeg/core 0.12.6（ffmpeg-core.js / .wasm 約30MB）
```

## ローカル開発

`file://` では動作しません。COOP/COEP ヘッダを返せるサーバーが必要です。

```bash
npx http-server -p 8080 -c-1 \
  -H "Cross-Origin-Opener-Policy: same-origin" \
  -H "Cross-Origin-Embedder-Policy: require-corp"
```

ブラウザで `http://localhost:8080/` を開いて確認します。

## デプロイ

xserver 等の対象ディレクトリ（例：`xenonsegawa.com/private-audio-extractor/`）に、本ディレクトリの
全ファイル（`vendor/` 含む）をそのままアップロードするだけです。サーバー側処理は不要です。

## ライセンス / License

本ツールの自作部分（`vendor/` を除く）は [MIT License](./LICENSE) で提供されます。
The source code of this tool (excluding `vendor/`) is licensed under the [MIT License](./LICENSE).

本ツールは [FFmpeg](https://ffmpeg.org)（LGPLv2.1）を
[ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) 経由で利用しています。
同梱の `@ffmpeg/ffmpeg` / `@ffmpeg/util` / `@ffmpeg/core` は各ライセンスに従い、
FFmpeg 本体のライセンス本文は [`vendor/ffmpeg/LICENSE.txt`](./vendor/ffmpeg/LICENSE.txt)（LGPLv2.1）を参照してください。
