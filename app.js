// どこにも送らない動画音声抽出ツール — メインロジック
//
// 何を: 動画ファイルから音声トラックを抽出し、音声ファイルとして手元に保存させる。
// なぜ: 動画を外部に送らずプライバシーを守るため、変換はブラウザ内(ffmpeg.wasm)で完結させる。
// どう: 自前ホストした ffmpeg.wasm を読み込み、選択ファイルを仮想FSに書き込んで ffmpeg を実行する。

import { FFmpeg } from './vendor/ffmpeg/index.js';
import { fetchFile, toBlobURL } from './vendor/util/index.js';

// ---- 定数 ------------------------------------------------------------------

// vendor 配下の絶対URL（worker 内からの動的 import を正しく解決させるため絶対化する）
const BASE = new URL('./vendor/', window.location.href);
const CORE_URL = new URL('core/ffmpeg-core.js', BASE).href;
const WASM_URL = new URL('core/ffmpeg-core.wasm', BASE).href;

// 出力形式ごとの MIME
const MIME = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

// 明らかに動画でない拡張子（これらはブロックする）。リストは緩めにし、未知拡張子は通す。
const BLOCKED_EXT = new Set([
  'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'heic', 'tiff',
  'txt', 'md', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'zip', 'rar', '7z', 'tar', 'gz',
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', // すでに音声ファイル
  'html', 'css', 'js', 'json', 'exe', 'dll',
]);

// ---- DOM ロックアップ ------------------------------------------------------

const $ = (id) => document.getElementById(id);
const el = {
  loading: $('loading'), loadBar: $('loadBar'), loadDetail: $('loadDetail'),
  bootError: $('bootError'), bootErrorMsg: $('bootErrorMsg'), bootErrorLog: $('bootErrorLog'),
  reloadBtn: $('reloadBtn'),
  main: $('main'),
  dropzone: $('dropzone'), fileInput: $('fileInput'),
  fileInfo: $('fileInfo'), fileName: $('fileName'), fileSize: $('fileSize'), fileType: $('fileType'),
  convertBtn: $('convertBtn'),
  converting: $('converting'), convStatus: $('convStatus'), convBar: $('convBar'),
  done: $('done'), downloadLink: $('downloadLink'), againBtn: $('againBtn'),
  convError: $('convError'), convErrorMsg: $('convErrorMsg'), convErrorLog: $('convErrorLog'),
  retryBtn: $('retryBtn'),
};

// ---- 状態 ------------------------------------------------------------------

let ffmpeg = null;
let selectedFile = null;
let lastObjectURL = null; // 前回のダウンロードURL（解放用）
let ffmpegLogs = [];      // 直近の変換ログ（エラー詳細表示用）

// ---- ユーティリティ --------------------------------------------------------

function show(node) { node.classList.remove('hidden'); }
function hide(node) { node.classList.add('hidden'); }

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '不明';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

function getExt(name) {
  const m = name.toLowerCase().match(/\.([^.]+)$/);
  return m ? m[1] : '';
}

function selectedFormat() {
  const r = document.querySelector('input[name="fmt"]:checked');
  return r ? r.value : 'm4a';
}

// ---- 初期化（ffmpeg.wasm 読み込み） ----------------------------------------

async function boot() {
  // crossOriginIsolated は COOP/COEP ヘッダが効いているかの指標。
  // 単一スレッド版coreは無くても動く場合があるため、ここでは警告に留めて続行する。
  if (!self.crossOriginIsolated) {
    console.warn('crossOriginIsolated=false: COOP/COEP ヘッダ(.htaccess)が効いていない可能性があります。');
  }

  ffmpeg = new FFmpeg();

  // 変換中の進捗とログを拾う
  ffmpeg.on('progress', ({ progress }) => {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    el.convBar.style.width = pct + '%';
  });
  ffmpeg.on('log', ({ message }) => {
    ffmpegLogs.push(message);
    if (ffmpegLogs.length > 500) ffmpegLogs.shift(); // 暴走防止
  });

  try {
    // 重い wasm(約30MB) はダウンロード進捗を出すため toBlobURL で先読みする。
    el.loadDetail.textContent = 'コアスクリプトを読み込み中…';
    const coreBlobURL = await toBlobURL(CORE_URL, 'text/javascript');

    el.loadDetail.textContent = '音声変換エンジン(約30MB)を読み込み中…';
    const wasmBlobURL = await toBlobURL(WASM_URL, 'application/wasm', true, ({ received, total }) => {
      if (total > 0) {
        const pct = Math.round((received / total) * 100);
        el.loadBar.style.width = pct + '%';
        el.loadDetail.textContent = `${formatBytes(received)} / ${formatBytes(total)}（${pct}%）`;
      } else {
        el.loadDetail.textContent = `${formatBytes(received)} 読み込み中…`;
      }
    });

    el.loadDetail.textContent = 'エンジンを初期化中…';
    await ffmpeg.load({ coreURL: coreBlobURL, wasmURL: wasmBlobURL });

    // 初期化完了 → メインUIへ
    hide(el.loading);
    show(el.main);
  } catch (e) {
    console.error(e);
    hide(el.loading);
    show(el.bootError);
    if (!self.crossOriginIsolated) {
      el.bootErrorMsg.textContent =
        'お使いの環境では音声変換エンジンを初期化できませんでした。ページの再読み込みをお試しください。';
    }
    el.bootErrorLog.textContent = String(e && e.stack ? e.stack : e);
  }
}

// ---- ファイル選択 ----------------------------------------------------------

function handleFile(file) {
  if (!file) return;

  const ext = getExt(file.name);
  // 明らかに動画でないものだけブロック（拡張子チェックは緩め）
  if (ext && BLOCKED_EXT.has(ext)) {
    showConvError('動画ファイルを選択してください。（画像・音声・文書ファイルは変換できません）');
    return;
  }

  selectedFile = file;

  // 直前の完了/エラー表示はリセット
  hide(el.done);
  hide(el.convError);

  el.fileName.textContent = file.name;
  el.fileSize.textContent = formatBytes(file.size);
  el.fileType.textContent = ext ? ext.toUpperCase() : '不明';
  show(el.fileInfo);

  el.convertBtn.disabled = false;
}

// ---- 変換 ------------------------------------------------------------------

function buildArgs(inputName, outputName, fmt) {
  switch (fmt) {
    case 'mp3':
      return ['-i', inputName, '-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k', outputName];
    case 'wav':
      return ['-i', inputName, '-vn', '-acodec', 'pcm_s16le', '-ar', '44100', '-ac', '2', outputName];
    case 'm4a':
    default:
      // M4A はまず copy（無劣化・最速）。失敗時は呼び出し側で再エンコードにフォールバック。
      return ['-i', inputName, '-vn', '-c:a', 'copy', outputName];
  }
}

async function runConvert() {
  if (!selectedFile || !ffmpeg) return;

  const file = selectedFile;
  const fmt = selectedFormat();
  const ext = getExt(file.name) || 'bin';
  // 元の拡張子を保ったまま書き込む（汎用名だとffmpegが形式判定に失敗することがある）
  const inputName = `input.${ext}`;
  const outputName = `output.${fmt}`;

  ffmpegLogs = [];

  // UI: 変換中へ
  hide(el.fileInfo);
  hide(el.done);
  hide(el.convError);
  el.convertBtn.disabled = true;
  el.convBar.style.width = '0%';
  el.convStatus.textContent = '変換中…（動画のサイズによっては時間がかかります）';
  show(el.converting);

  try {
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    let ret = await ffmpeg.exec(buildArgs(inputName, outputName, fmt));

    // M4A の copy が失敗（音声がAAC以外など）したら AAC 再エンコードにフォールバック
    if (fmt === 'm4a' && ret !== 0) {
      ffmpegLogs.push('--- copy 失敗。AAC再エンコードにフォールバックします ---');
      try { await ffmpeg.deleteFile(outputName); } catch (_) { /* 出力未生成なら無視 */ }
      ret = await ffmpeg.exec(['-i', inputName, '-vn', '-c:a', 'aac', '-b:a', '192k', outputName]);
    }

    // 出力ファイルの読み出しを試みる
    let data = null;
    try {
      data = await ffmpeg.readFile(outputName);
    } catch (_) {
      data = null;
    }

    // 入力ファイルは先に解放（メモリ節約）
    try { await ffmpeg.deleteFile(inputName); } catch (_) {}

    if (!data || data.length === 0) {
      try { await ffmpeg.deleteFile(outputName); } catch (_) {}
      throw new Error(detectFailureReason());
    }

    // 出力 → Blob → ダウンロードURL
    const blob = new Blob([data.buffer], { type: MIME[fmt] });
    if (lastObjectURL) URL.revokeObjectURL(lastObjectURL);
    lastObjectURL = URL.createObjectURL(blob);

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'audio';
    el.downloadLink.href = lastObjectURL;
    el.downloadLink.download = `${baseName}.${fmt}`;

    // 出力ファイルも仮想FSから解放
    try { await ffmpeg.deleteFile(outputName); } catch (_) {}

    hide(el.converting);
    show(el.done);
  } catch (e) {
    console.error(e);
    hide(el.converting);
    el.convertBtn.disabled = false;
    showConvError(e && e.message ? e.message : '変換に失敗しました。');
  }
}

// ffmpeg のログから失敗理由を推定し、利用者向けメッセージを返す
function detectFailureReason() {
  const log = ffmpegLogs.join('\n');
  if (/does not contain any stream|Output file (#0 )?does not contain|Audio: none|no streams/i.test(log)
      || /Stream map .* matches no streams/i.test(log)) {
    return 'この動画には音声が含まれていないようです。';
  }
  if (/Invalid data found|moov atom not found|Error opening input|could not find codec|Unknown input format/i.test(log)) {
    return 'この形式・ファイルは処理できませんでした。MP4 などに変換してから再度お試しください。（ファイルが壊れている可能性もあります）';
  }
  return '変換に失敗しました。ファイル形式が対応していないか、ファイルが壊れている可能性があります。';
}

// ---- エラー/リセット表示 ---------------------------------------------------

function showConvError(msg) {
  el.convErrorMsg.textContent = msg;
  el.convErrorLog.textContent = ffmpegLogs.length ? ffmpegLogs.join('\n') : '(ログなし)';
  show(el.convError);
}

function resetToSelect() {
  hide(el.done);
  hide(el.convError);
  if (selectedFile) {
    show(el.fileInfo);
    el.convertBtn.disabled = false;
  }
}

// ---- イベント結線 ----------------------------------------------------------

function wireEvents() {
  el.reloadBtn.addEventListener('click', () => location.reload());

  // ドロップゾーン: クリックで選択
  el.dropzone.addEventListener('click', () => el.fileInput.click());
  el.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
  });
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleFile(e.target.files[0]);
  });

  // ドラッグ&ドロップ
  ['dragenter', 'dragover'].forEach((ev) =>
    el.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      el.dropzone.classList.add('dragover');
    }));
  ['dragleave', 'dragend'].forEach((ev) =>
    el.dropzone.addEventListener(ev, () => el.dropzone.classList.remove('dragover')));
  el.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });

  el.convertBtn.addEventListener('click', runConvert);
  el.againBtn.addEventListener('click', resetToSelect);
  el.retryBtn.addEventListener('click', () => { hide(el.convError); runConvert(); });
}

// ---- 起動 ------------------------------------------------------------------

wireEvents();
boot();
