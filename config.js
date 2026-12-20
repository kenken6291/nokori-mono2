/* のこりものレシピ — config.js（環境ごとの設定）
   GASを新しくデプロイしてURLが変わったときは、ここだけを書き換えてください。
   ※ app.js より先に読み込みます（index.html の <script> の順番） */
window.APP_CONFIG = {
  // GASのウェブアプリURL（デプロイ → ウェブアプリ → …/exec）
  GAS_URL: 'https://script.google.com/macros/s/AKfycbxns2T5Ic1C5EGkW33jKfPR4j258w572kTaIFqm_0BTnobtze8Hbnkl_7l1R17kcnWS/exec',

  // サーバーの応答を待つ時間（ミリ秒）。献立づくりなどAIを使う処理があるため長めにしています
  TIMEOUT_MS: 90000,

  // ログイン画面の背景動画（Google Earth Studio で書き出した mp4 など）。空欄なら動画なし
  //   例：リポジトリに media/earth.mp4 を置いて 'media/earth.mp4'
  //   Google ドライブの動画は「リンクを知っている全員」に共有し、ファイルIDを BG_VIDEO_DRIVE_ID に入れても表示できます
  BG_VIDEO_URL: '',
  BG_VIDEO_DRIVE_ID: '',

  // 共有リンク（LINEなど）に使う公開URL。空欄なら今開いているページのURLを使います
  PUBLIC_URL: 'https://kenken6291.github.io/nokori-mono2/',
};
