/* のこりものレシピ — ext.js（v3 の追加機能）
   app.js のあとに読み込みます（app.js の関数・state を使います）。
   - 公開範囲（非公開・一般公開・会員に公開・指定した会員に公開）と公開相手のグループ
   - 公開の管理（一覧で変更・まとめて変更） / 公開範囲の初期値
   - LINE・ほかのアプリでの共有、共有リンク（?r= / ?m= / ?e=）から開く
   - ログインしていない人向けの公開ページ / みんなのレシピ・ネットのレシピ
   - 料理イベント（写真から読み取り）
   - Gemini TTS の読み上げ（端末の読み上げに自動で切り替え） / 言葉の間が空いても止まりにくい音声入力
   - 料理のふるさと（Google Earth / Google Earth Studio 用） / 背景動画
   - 使い方・注意事項 */
'use strict';

const VIS_ORDER = ['private', 'public', 'members', 'specified'];
const VIS_LABEL = { private: '非公開', public: '一般公開', members: '会員に公開', specified: '指定した会員に公開' };
const VIS_SHORT = { private: '非公開', public: '一般公開', members: '会員に公開', specified: '指定した会員' };
const VIS_DESC = {
  private: '自分だけが見られます',
  public: 'ログインしていない人も見られます（共有リンクを知っている人・公開ページ）',
  members: 'ログインした会員なら誰でも見られます',
  specified: '選んだグループ・会員だけが見られます（家族・友人など）',
};
const VIS_ICON = { private: '🔒', public: '🌐', members: '👥', specified: '👪' };
const KIND_LABEL = { recipe: 'レシピ', menu: '献立', event: 'イベント' };
const KIND_PARAM = { recipe: 'r', menu: 'm', event: 'e' };
const VOICE_KEY = 'nokori.voice.v3';
const TTS_VOICES = [
  ['Kore', '落ち着いた声'], ['Aoede', 'やわらかい声'], ['Leda', '若々しい声'], ['Zephyr', '明るい声'],
  ['Puck', '元気な声'], ['Charon', '低めの声'], ['Fenrir', '力強い声'], ['Orus', 'しっかりした声'],
];

const EXT = {
  shared: { scope: '', q: null, items: [], offset: 0, hasMore: false, total: 0, loading: false },
  pub: { tab: 'members', q: '', items: [], offset: 0, hasMore: false, loading: false },
  groups: null,
  events: null,
  evView: 'upcoming',
  share: null,
  smKind: 'recipes',
  smFilter: 'all',
  smSel: new Set(),
  pendingLink: null,
  evDraftImage: '',
};

/* ========== 小道具 ========== */

function visBadge(v) {
  v = VIS_ORDER.includes(v) ? v : 'private';
  return `<span class="vis vis-${v}">${VIS_ICON[v]} ${esc(VIS_SHORT[v])}</span>`;
}

function publicBase() {
  const cfg = (window.APP_CONFIG && window.APP_CONFIG.PUBLIC_URL) || '';
  return cfg || (location.origin + location.pathname);
}

function shareUrl(kind, id) {
  return `${publicBase()}?${KIND_PARAM[kind]}=${encodeURIComponent(id)}`;
}

function voicePrefs() {
  try { return Object.assign({ engine: 'gemini', voice: 'Kore', rate: 1 }, JSON.parse(localStorage.getItem(VOICE_KEY) || '{}')); } catch (e) { return { engine: 'gemini', voice: 'Kore', rate: 1 }; }
}

function saveVoicePrefs(p) {
  try { localStorage.setItem(VOICE_KEY, JSON.stringify(p)); } catch (e) { /* noop */ }
}

function openX(html, cls = '') {
  const dlg = $('#x-dialog');
  dlg.className = `recipe-dialog x-dialog ${cls}`;
  dlg.innerHTML = `<div class="sheet"><div class="sheet-bar"><button type="button" class="sheet-close" data-x="x-close">閉じる</button></div>${html}</div>`;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  attachVoiceButtons(dlg);
  return dlg;
}

function closeX() {
  const dlg = $('#x-dialog');
  if (dlg.open) dlg.close();
}

function loggedIn() { return !!(state.token && state.user && !state.user.mustChangePassword); }

/* ========== 共有（LINE など） ========== */

function shareButtons(kind, id, title, vis) {
  const warn = vis === 'private'
    ? '<p class="share-warn">今は「非公開」なので、リンクを送っても相手は見られません。公開範囲を変えてから送ってください。</p>'
    : (vis === 'members' || vis === 'specified') ? '<p class="hint">相手はログインすると見られます（会員登録が必要です）。</p>' : '';
  return `<div class="share-row">
      <button type="button" class="btn btn-line" data-x="line" data-kind="${kind}" data-id="${esc(id)}" data-title="${esc(title)}">LINEで送る</button>
      <button type="button" class="btn btn-outline btn-small" data-x="os-share" data-kind="${kind}" data-id="${esc(id)}" data-title="${esc(title)}">ほかのアプリ</button>
      <button type="button" class="btn btn-outline btn-small" data-x="copy-link" data-kind="${kind}" data-id="${esc(id)}">リンクをコピー</button>
    </div>${warn}`;
}

function shareMessage(kind, title, url) {
  return `【のこりものレシピ】${KIND_LABEL[kind]}「${title}」\n${url}`;
}

function shareLine(kind, id, title) {
  const url = shareUrl(kind, id);
  // LINEアプリ（スマホ）・LINE（パソコン）どちらでも、送り先を選ぶ画面が開きます
  window.open(`https://line.me/R/share?text=${encodeURIComponent(shareMessage(kind, title, url))}`, '_blank', 'noopener');
}

async function shareOs(kind, id, title) {
  const url = shareUrl(kind, id);
  if (navigator.share) {
    try { await navigator.share({ title: `のこりものレシピ｜${title}`, text: shareMessage(kind, title, ''), url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copyText(shareMessage(kind, title, url), 'リンクをコピーしました。LINEやメールに貼り付けてください');
}

/* ========== 公開範囲の編集 ========== */

async function ensureGroups(force = false) {
  if (EXT.groups && !force) return EXT.groups;
  const d = await api('listGroups');
  EXT.groups = d.groups;
  return EXT.groups;
}

/** 公開範囲を選ぶダイアログ。onSaved(visibility, shareTo) */
async function openVisibilityEditor({ kind, ids, title, visibility, shareTo, onSaved }) {
  visibility = visibility || 'private';
  shareTo = shareTo || { groups: [], users: [] };
  let groups = [];
  try { groups = await ensureGroups(); } catch (err) { if (err.code === 'AUTH') return; }
  const people = new Map();
  groups.forEach((g) => g.members.forEach((m) => people.set(m.id, m.nickname)));

  openX(`<h2 class="sheet-title">公開範囲${ids.length > 1 ? `（${ids.length}件まとめて）` : ''}</h2>
    ${title ? `<p class="sheet-summary">${esc(title)}</p>` : ''}
    <form id="vis-form" class="form" novalidate>
      <div class="vis-options">
        ${VIS_ORDER.map((v) => `<label class="vis-opt"><input type="radio" name="vis" value="${v}"${v === visibility ? ' checked' : ''}>
          <span><strong>${VIS_ICON[v]} ${esc(VIS_LABEL[v])}</strong><small>${esc(VIS_DESC[v])}</small></span></label>`).join('')}
      </div>
      <div class="vis-specified" ${visibility === 'specified' ? '' : 'hidden'}>
        <h4 class="sub-h">公開する相手</h4>
        ${groups.length ? `<p class="hint">グループ</p><div class="chip-checks">${groups.map((g) => `<label class="chip-check"><input type="checkbox" name="g" value="${esc(g.id)}"${shareTo.groups.includes(g.id) ? ' checked' : ''}><span>${esc(g.name)}（${g.members.length}人）</span></label>`).join('')}</div>` : '<p class="hint">まだグループがありません。</p>'}
        ${people.size ? `<p class="hint">ひとりずつ選ぶ</p><div class="chip-checks">${[...people].map(([id, nick]) => `<label class="chip-check"><input type="checkbox" name="u" value="${esc(id)}"${shareTo.users.includes(id) ? ' checked' : ''}><span>${esc(nick)}</span></label>`).join('')}</div>` : ''}
        <button type="button" class="btn-link" data-x="group-new" data-return="1">＋ グループを作る（家族・友人など）</button>
      </div>
      <p class="form-msg" role="alert"></p>
      <button type="submit" class="btn btn-primary btn-block">この公開範囲にする</button>
    </form>`);

  const form = $('#vis-form');
  form.addEventListener('change', (e) => {
    if (e.target.name === 'vis') $('.vis-specified', form).hidden = e.target.value !== 'specified';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const vis = form.vis.value;
    const to = {
      groups: $$('input[name="g"]:checked', form).map((x) => x.value),
      users: $$('input[name="u"]:checked', form).map((x) => x.value),
    };
    if (vis === 'specified' && !to.groups.length && !to.users.length) return formMsg(form, '公開する相手を1つ以上選んでください');
    const btn = $('[type="submit"]', form);
    setBusy(btn, true);
    try {
      const d = await api('setVisibility', { kind, ids, visibility: vis, shareTo: to });
      closeX();
      toast(`${VIS_LABEL[d.visibility]}にしました${ids.length > 1 ? `（${d.updated}件）` : ''}`);
      if (onSaved) onSaved(d.visibility, d.shareTo);
    } catch (err) {
      if (err.code !== 'AUTH') formMsg(form, err.message);
    } finally {
      setBusy(btn, false);
    }
  });
}

function shareTargetsText(shareTo) {
  if (!shareTo || !EXT.groups) return '';
  const names = [];
  (shareTo.groups || []).forEach((gid) => { const g = EXT.groups.find((x) => x.id === gid); if (g) names.push(g.name); });
  const people = new Map();
  EXT.groups.forEach((g) => g.members.forEach((m) => people.set(m.id, m.nickname)));
  (shareTo.users || []).forEach((uid) => { if (people.has(uid)) names.push(people.get(uid)); });
  return names.join('・');
}

/* ========== レシピの詳細に足す部分（app.js の renderDialog から呼ばれる） ========== */

function extRecipeTop(item) {
  if (item.mine === false || !loggedIn()) {
    return item.visibility && item.visibility !== 'private' ? shareButtons('recipe', item.id, item.recipe.title, item.visibility) : '';
  }
  const who = item.visibility === 'specified' ? shareTargetsText(item.shareTo) : '';
  return `<div class="vis-bar">
      <div class="vis-now">${visBadge(item.visibility)}${who ? `<span class="vis-who">${esc(who)}</span>` : ''}</div>
      <button type="button" class="btn btn-outline btn-small" data-x="vis-edit" data-kind="recipe" data-id="${esc(item.id)}">公開範囲を変える</button>
    </div>
    ${shareButtons('recipe', item.id, item.recipe.title, item.visibility)}`;
}

function extSpeakButton(id) {
  return `<button type="button" class="speak-btn" data-x="speak" data-id="${esc(id)}" aria-label="作り方を読み上げる">▶ 読み上げ</button>`;
}

function extNoSteps(item) {
  const src = item.source || {};
  const link = /^https?:\/\//.test(src.url || '')
    ? `<a class="btn btn-outline" href="${esc(src.url)}" target="_blank" rel="noopener noreferrer">${esc(src.siteName || '出典のページ')}で作り方を見る</a>` : '';
  return `<div class="no-steps">
      <p>このレシピは、材料と出典のリンクだけを保存しています。作り方は出典のページでご覧ください。</p>
      ${link}
      ${item.web && loggedIn() ? `<button type="button" class="btn btn-primary" data-x="web-to-mine" data-id="${esc(item.id)}">この材料でAIに作り方を考えてもらう（自分のレシピに保存）</button>` : ''}
      ${item.web && !loggedIn() ? '<p class="hint">ログインすると、この材料でAIに作り方を考えてもらえます。</p>' : ''}
    </div>`;
}

function extRecipeBottom(item) {
  const parts = [];
  if (loggedIn()) {
    parts.push(`<button type="button" class="btn btn-outline" data-x="place" data-id="${esc(item.id)}">🌏 この料理のふるさと（Google Earth）</button>`);
    if (item.mine === false && !item.web) parts.push(`<button type="button" class="btn btn-outline" data-x="copy-shared" data-id="${esc(item.id)}">自分のレシピに保存</button>`);
    if (item.web) parts.push(`<button type="button" class="btn btn-outline" data-x="copy-shared" data-id="${esc(item.id)}">材料とリンクを自分のレシピに保存</button>`);
  } else if (item.mine === false) {
    parts.push('<button type="button" class="btn btn-outline" data-x="to-login">ログインして自分のレシピに保存</button>');
  }
  return parts.length ? `<div class="ext-actions">${parts.join('')}</div>` : '';
}

/* ========== 献立の公開バー（app.js の renderPlan から呼ばれる） ========== */

function extMenuShareBar(plan) {
  if (!loggedIn() || !plan || !plan.id) return '';
  const m = state.menuList.find((x) => x.id === plan.id) || {};
  const vis = m.visibility || 'private';
  return `<div class="vis-bar menu-vis">
      <div class="vis-now">${visBadge(vis)}<span class="vis-who">${vis === 'specified' ? esc(shareTargetsText(m.shareTo)) : ''}</span></div>
      <button type="button" class="btn btn-outline btn-small" data-x="vis-edit" data-kind="menu" data-id="${esc(plan.id)}">公開範囲</button>
      <button type="button" class="btn btn-line btn-small" data-x="line" data-kind="menu" data-id="${esc(plan.id)}" data-title="${esc(plan.title)}">LINEで送る</button>
    </div>`;
}

/* ========== みんなのレシピ・ネットのレシピ（レシピタブ） ========== */

async function extLoadShared(filter, more = false) {
  const scope = filter === 'web' ? 'web' : 'members';
  const box = $('#recipes-list');
  const sh = EXT.shared;
  if (!more) {
    sh.scope = scope;
    sh.q = state.recipeQuery;
    sh.items = [];
    sh.offset = 0;
    box.innerHTML = '<p class="list-status">読み込んでいます…</p>';
  }
  sh.loading = true;
  try {
    const d = await api('listShared', { kind: 'recipe', scope, q: sh.q, offset: sh.offset });
    d.items.forEach(cacheRecipe);
    sh.items = sh.items.concat(d.items.map((x) => x.id));
    sh.offset += d.items.length;
    sh.hasMore = d.hasMore;
    sh.total = d.total;
    extRenderShared(true);
  } catch (err) {
    if (err.code !== 'AUTH') box.innerHTML = `<p class="list-status">${esc(err.message)}</p>`;
  } finally {
    sh.loading = false;
  }
}

function extRenderShared(fromLoad = false) {
  const sh = EXT.shared;
  const scope = state.recipeFilter === 'web' ? 'web' : 'members';
  if (!fromLoad && (sh.scope !== scope || sh.q !== state.recipeQuery)) { extLoadShared(state.recipeFilter); return; }
  const box = $('#recipes-list');
  const items = sh.items.map((id) => state.recipes.get(id)).filter(Boolean);
  if (!items.length) {
    box.innerHTML = `<div class="empty"><strong>${sh.q ? '見つかりませんでした' : scope === 'web' ? 'ネットのレシピはまだありません' : 'まだ公開されたレシピがありません'}</strong>
      <p>${scope === 'web' ? '自動収集が始まると、毎日少しずつ増えていきます。' : '会員の方が公開したレシピ（家族・友人に公開されたものを含む）がここに並びます。'}</p></div>`;
    return;
  }
  box.innerHTML = `<p class="list-count">${sh.total}件</p>${items.map(listRow).join('')}`
    + (sh.hasMore ? '<button type="button" class="btn btn-outline btn-block" data-x="shared-more">もっと見る</button>' : '');
}

/* ========== 公開の管理 ========== */

async function openShareManage() {
  if (!loggedIn()) return;
  switchTab('share');
}

async function loadShareManage() {
  const box = $('#share-manage');
  box.innerHTML = '<p class="list-status">読み込んでいます…</p>';
  try {
    const [d] = await Promise.all([api('myShareList'), ensureGroups().catch(() => [])]);
    EXT.share = d;
    EXT.smSel.clear();
    renderShareManage();
  } catch (err) {
    if (err.code !== 'AUTH') box.innerHTML = `<p class="list-status">${esc(err.message)}</p>`;
  }
}

function renderShareManage() {
  const d = EXT.share;
  if (!d) return;
  $$('[data-x="sm-kind"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === EXT.smKind)));
  const all = d[EXT.smKind] || [];
  const counts = { all: all.length };
  VIS_ORDER.forEach((v) => { counts[v] = all.filter((x) => x.visibility === v).length; });
  $('#sm-filter').innerHTML = ['all', ...VIS_ORDER].map((v) => `<label class="seg"><input type="radio" name="smFilter" value="${v}"${EXT.smFilter === v ? ' checked' : ''}><span>${v === 'all' ? 'すべて' : esc(VIS_SHORT[v])} ${counts[v]}</span></label>`).join('');
  const list = EXT.smFilter === 'all' ? all : all.filter((x) => x.visibility === EXT.smFilter);
  const kind = EXT.smKind.replace(/s$/, '');
  const box = $('#share-manage');
  if (!list.length) {
    box.innerHTML = `<div class="empty"><strong>${KIND_LABEL[kind]}はありません</strong></div>`;
    return;
  }
  const sel = EXT.smSel;
  box.innerHTML = `<div class="sm-bulk">
      <label class="check"><input type="checkbox" data-sm-all ${list.every((x) => sel.has(x.id)) ? 'checked' : ''}><span>すべて選ぶ</span></label>
      <span class="sm-count">${sel.size}件を選択中</span>
      <button type="button" class="btn btn-outline btn-small" data-x="sm-bulk" ${sel.size ? '' : 'disabled'}>選んだものの公開範囲を変える</button>
    </div>
    <ul class="sm-list">${list.map((x) => `<li class="sm-row">
      <label class="sm-check"><input type="checkbox" data-sm-id="${esc(x.id)}" ${sel.has(x.id) ? 'checked' : ''}><span class="sr-only">選ぶ</span></label>
      <div class="sm-text">
        <span class="sm-title">${esc(x.title)}</span>
        <span class="sm-sub">${esc(x.date ? (x.date.length > 10 ? formatDate(x.date) : x.date) : '')}${x.visibility === 'specified' ? ` ・ ${esc(shareTargetsText(x.shareTo))}` : ''}</span>
      </div>
      <select class="sm-select" data-sm-vis="${esc(x.id)}" aria-label="公開範囲">
        ${VIS_ORDER.map((v) => `<option value="${v}"${v === x.visibility ? ' selected' : ''}>${VIS_ICON[v]} ${esc(VIS_SHORT[v])}</option>`).join('')}
      </select>
      <button type="button" class="sm-line" data-x="line" data-kind="${kind}" data-id="${esc(x.id)}" data-title="${esc(x.title)}" aria-label="LINEで送る">LINE</button>
    </li>`).join('')}</ul>`;
}

async function quickSetVisibility(id, vis) {
  const kind = EXT.smKind.replace(/s$/, '');
  const row = (EXT.share[EXT.smKind] || []).find((x) => x.id === id);
  if (!row) return;
  const apply = (v, to) => {
    row.visibility = v;
    row.shareTo = to;
    syncVisibility(kind, [id], v, to);
    renderShareManage();
  };
  if (vis === 'specified') {
    openVisibilityEditor({ kind, ids: [id], title: row.title, visibility: 'specified', shareTo: row.shareTo, onSaved: apply });
    renderShareManage();
    return;
  }
  try {
    const d = await api('setVisibility', { kind, ids: [id], visibility: vis });
    apply(d.visibility, d.shareTo);
    toast(`「${row.title}」を${VIS_LABEL[vis]}にしました`);
  } catch (err) {
    renderShareManage();
    if (err.code !== 'AUTH') toast(err.message, 'error');
  }
}

/** 公開範囲を変えたら、ほかの画面のキャッシュにも反映する */
function syncVisibility(kind, ids, vis, shareTo) {
  ids.forEach((id) => {
    if (kind === 'recipe') {
      const r = state.recipes.get(id);
      if (r) { r.visibility = vis; r.shareTo = shareTo; }
    } else if (kind === 'menu') {
      const m = state.menuList.find((x) => x.id === id);
      if (m) { m.visibility = vis; m.shareTo = shareTo; }
    } else if (kind === 'event' && EXT.events) {
      const e = EXT.events.mine.find((x) => x.id === id);
      if (e) { e.visibility = vis; e.shareTo = shareTo; }
    }
    if (EXT.share) {
      const row = (EXT.share[`${kind}s`] || []).find((x) => x.id === id);
      if (row) { row.visibility = vis; row.shareTo = shareTo; }
    }
  });
}

/* ========== グループ（公開相手） ========== */

async function renderGroupsBox() {
  const box = $('#groups-box');
  if (!box) return;
  box.innerHTML = '<p class="hint">読み込んでいます…</p>';
  try {
    const groups = await ensureGroups(true);
    box.innerHTML = groups.length ? `<ul class="group-list">${groups.map((g) => `<li>
        <button type="button" class="group-row" data-x="group-edit" data-id="${esc(g.id)}">
          <strong>${esc(g.name)}</strong><span>${g.members.length ? g.members.map((m) => esc(m.nickname)).join('・') : 'まだ誰もいません'}</span>
        </button></li>`).join('')}</ul>` : '<p class="hint">まだグループがありません。「家族」「友人」などを作っておくと、公開する相手を選ぶのが簡単になります。</p>';
  } catch (err) {
    if (err.code !== 'AUTH') box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
  }
}

function openGroupEditor(group) {
  const g = group ? { id: group.id, name: group.name, members: group.members.slice() } : { id: '', name: '', members: [] };
  const render = () => {
    openX(`<h2 class="sheet-title">${g.id ? 'グループを編集' : 'グループを作る'}</h2>
      <form id="group-form" class="form" novalidate>
        <div class="field">
          <label for="grp-name">グループの名前</label>
          <input id="grp-name" name="name" maxlength="20" value="${esc(g.name)}" placeholder="例：家族、友人、料理サークル" required>
        </div>
        <div class="field">
          <span class="field-label">メンバー（${g.members.length}人）</span>
          <div class="chips">${g.members.map((m, i) => `<span class="chip">${esc(m.nickname)}<button type="button" data-x="grp-remove" data-i="${i}" aria-label="${esc(m.nickname)}を外す">×</button></span>`).join('') || '<span class="hint">まだ誰もいません</span>'}</div>
        </div>
        <div class="field">
          <label for="grp-email">会員のメールアドレスで追加</label>
          <div class="ing-entry">
            <input id="grp-email" type="email" inputmode="email" autocomplete="off" placeholder="相手が会員登録したメールアドレス">
            <button type="button" class="btn btn-ink" data-x="grp-add">追加</button>
          </div>
          <p class="hint">相手には通知されません。相手がまだ会員でない場合は、先に会員登録してもらってください。</p>
        </div>
        <p class="form-msg" role="alert"></p>
        <button type="submit" class="btn btn-primary btn-block">保存する</button>
        ${g.id ? '<button type="button" class="btn btn-danger-text btn-block" data-x="grp-delete">このグループを削除</button>' : ''}
      </form>`);
    const form = $('#group-form');
    form.name.addEventListener('input', (e) => { g.name = e.target.value; });
    $('#grp-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-x="grp-add"]').click(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      g.name = form.name.value.trim();
      if (!g.name) return formMsg(form, 'グループの名前を入れてください');
      const btn = $('[type="submit"]', form);
      setBusy(btn, true);
      try {
        await api('saveGroup', { id: g.id, name: g.name, memberIds: g.members.map((m) => m.id) });
        closeX();
        toast('グループを保存しました');
        EXT.groups = null;
        renderGroupsBox();
      } catch (err) {
        if (err.code !== 'AUTH') formMsg(form, err.message);
      } finally {
        setBusy(btn, false);
      }
    });
  };
  EXT.groupDraft = { g, render };
  render();
}

async function groupAddMember() {
  const { g, render } = EXT.groupDraft;
  const input = $('#grp-email');
  const email = input.value.trim();
  const form = $('#group-form');
  if (!email) return formMsg(form, 'メールアドレスを入れてください');
  try {
    const d = await api('findMember', { email });
    if (g.members.some((m) => m.id === d.member.id)) return formMsg(form, `${d.member.nickname}さんはもう入っています`);
    g.name = form.name.value;
    g.members.push(d.member);
    render();
    toast(`${d.member.nickname}さんを追加しました（「保存する」で確定）`);
  } catch (err) {
    if (err.code !== 'AUTH') formMsg(form, err.message);
  }
}

/* ========== 公開範囲の初期値 ========== */

function renderShareDefaults() {
  const box = $('#share-defaults');
  if (!box) return;
  const def = Object.assign({ recipe: 'public', imported: 'private', menu: 'private', event: 'private' }, (state.settings && state.settings.shareDefaults) || {});
  const row = (key, label, note) => `<div class="field def-row">
      <label for="def-${key}">${esc(label)}</label>
      <select id="def-${key}" data-def="${key}">${['private', 'public', 'members'].map((v) => `<option value="${v}"${def[key] === v ? ' selected' : ''}>${VIS_ICON[v]} ${esc(VIS_SHORT[v])}</option>`).join('')}</select>
      ${note ? `<p class="hint">${esc(note)}</p>` : ''}
    </div>`;
  box.innerHTML = row('recipe', 'AIが考えたレシピ・献立から作ったレシピ', '')
    + row('imported', 'サイト・本・写真から取り込んだレシピ', '取り込んだレシピには、作った人の権利があります。公開する場合は、出典を確認のうえ自己責任でお願いします。')
    + row('menu', '献立', '')
    + row('event', 'イベント', '');
}

/* ========== 共有リンク（?r= / ?m= / ?e=）から開く ========== */

function readShareParams() {
  const p = new URLSearchParams(location.search);
  for (const [kind, key] of Object.entries(KIND_PARAM)) {
    const id = p.get(key);
    if (id) return { kind, id };
  }
  return null;
}

async function openSharedLink(link) {
  try {
    const d = await api('getShared', { kind: link.kind, id: link.id });
    EXT.pendingLink = null;
    history.replaceState(null, '', location.pathname);
    if (d.kind === 'recipe') {
      cacheRecipe(d.recipe);
      openRecipe(d.recipe.id);
    } else if (d.kind === 'event') {
      showEventDetail(d.event);
    } else {
      showSharedMenu(d.menu);
    }
  } catch (err) {
    if (err.code === 'LOGIN') {
      EXT.pendingLink = link;
      showView('auth');
      setAuthTab('login');
      formMsg($('#form-login'), `${err.message}（ログイン後に自動で開きます）`, 'success');
    } else {
      history.replaceState(null, '', location.pathname);
      toast(err.message, 'error');
    }
  }
}

function showSharedMenu(menu) {
  const plan = menu.plan || { days: [] };
  const sh = plan.shopping;
  openX(`<h2 class="sheet-title">${esc(menu.title)}</h2>
    <p class="sheet-summary">${esc(menu.ownerNickname || '')}${menu.ownerNickname ? 'さんの献立・' : ''}${esc(menu.startDate)}〜${esc(menu.endDate)}</p>
    <div class="ro-days">${(plan.days || []).map((day) => `<section class="ro-day">
      <h3>${esc(dayLabel(day.date))}</h3>
      ${(day.meals || []).map((meal) => `<div class="ro-meal"><span class="meal-label meal-${esc(meal.type)}">${esc(MEAL_LABELS[meal.type] || '')}</span>
        <ul>${(meal.dishes || []).map((x) => `<li><span class="role">${esc(x.role || '')}</span>${esc(x.name)}${x.summary ? `<small>${esc(x.summary)}</small>` : ''}</li>`).join('') || '<li class="hint">なし</li>'}</ul></div>`).join('')}
    </section>`).join('')}</div>
    ${sh && sh.items && sh.items.length ? `<section class="sec"><h3>買い物リスト</h3><ul class="ro-shop">${sh.items.map((x) => `<li>${x.checked ? '☑' : '□'} ${esc(x.name)}${x.amount ? `　${esc(x.amount)}` : ''}</li>`).join('')}</ul></section>` : ''}
    ${shareButtons('menu', menu.id, menu.title, menu.visibility)}`);
}

/* ========== ログインしていない人向けの公開ページ ========== */

function showPublic() {
  showView('public');
  loadPublic();
}

async function loadPublic(more = false) {
  const pb = EXT.pub;
  const box = $('#pub-list');
  $$('[data-x="pub-tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === pb.tab)));
  if (!more) { pb.items = []; pb.offset = 0; box.innerHTML = '<p class="list-status">読み込んでいます…</p>'; }
  pb.loading = true;
  try {
    if (pb.tab === 'events') {
      const d = await api('listEvents');
      const today = todayYmd();
      const list = d.others.concat(d.mine).filter((e) => e.date >= today && (!pb.q || `${e.title} ${e.place} ${e.detail}`.includes(pb.q)));
      EXT.pubEvents = list;
      box.innerHTML = list.length ? list.map(eventCard).join('') : '<div class="empty"><strong>公開されているイベントはありません</strong></div>';
      return;
    }
    const kind = pb.tab === 'menus' ? 'menu' : 'recipe';
    const d = await api('listShared', { kind, scope: pb.tab === 'web' ? 'web' : 'members', q: pb.q, offset: pb.offset });
    if (kind === 'recipe') d.items.forEach(cacheRecipe);
    pb.items = pb.items.concat(d.items);
    pb.offset += d.items.length;
    pb.hasMore = d.hasMore;
    const rows = kind === 'recipe'
      ? pb.items.map((x) => listRow(state.recipes.get(x.id) || x)).join('')
      : pb.items.map((m) => `<article class="row"><button type="button" class="row-open" data-x="open-menu" data-id="${esc(m.id)}">
          <span class="row-thumb"><span aria-hidden="true">🗓️</span></span>
          <span class="row-text"><span class="row-title">${esc(m.title)}</span><span class="row-sub"><span class="row-owner">${esc(m.ownerNickname)}</span><span>${esc(m.startDate)}〜</span></span></span>
        </button></article>`).join('');
    box.innerHTML = (rows || '<div class="empty"><strong>まだありません</strong></div>')
      + (pb.hasMore ? '<button type="button" class="btn btn-outline btn-block" data-x="pub-more">もっと見る</button>' : '');
  } catch (err) {
    box.innerHTML = `<p class="list-status">${esc(err.message)}</p>`;
  } finally {
    pb.loading = false;
  }
}

/* ========== 料理イベント ========== */

async function loadEvents(force = false) {
  const box = $('#events-list');
  if (!EXT.events || force) box.innerHTML = '<p class="list-status">読み込んでいます…</p>';
  try {
    const [d] = await Promise.all([api('listEvents'), ensureGroups().catch(() => [])]);
    EXT.events = d;
    renderEvents();
  } catch (err) {
    if (err.code !== 'AUTH') box.innerHTML = `<p class="list-status">${esc(err.message)}</p>`;
  }
}

function eventDateText(e) {
  const t = e.startTime ? ` ${e.startTime}${e.endTime ? `〜${e.endTime}` : ''}` : '';
  return `${e.date ? dayLabel(e.date) : ''}${t}`;
}

function eventCard(e) {
  return `<article class="ev-card ${e.date < todayYmd() ? 'is-past' : ''}">
    <button type="button" class="ev-open" data-x="ev-open" data-id="${esc(e.id)}">
      <span class="ev-thumb">${e.imageUrl ? `<img src="${esc(e.imageUrl)}" alt="" loading="lazy">` : '<span aria-hidden="true">🍲</span>'}</span>
      <span class="ev-text">
        <span class="ev-date">${esc(eventDateText(e))}</span>
        <span class="ev-title">${esc(e.title)}</span>
        <span class="ev-sub">${e.place ? `📍${esc(e.place)}` : ''}${!e.mine && e.ownerNickname ? `<span class="row-owner">${esc(e.ownerNickname)}</span>` : ''}${e.mine ? visBadge(e.visibility) : ''}</span>
      </span>
    </button>
  </article>`;
}

function renderEvents() {
  const d = EXT.events;
  if (!d) return;
  $$('[data-x="ev-view"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === EXT.evView)));
  const today = todayYmd();
  let list;
  if (EXT.evView === 'mine') list = d.mine.slice().reverse();
  else if (EXT.evView === 'past') list = d.mine.concat(d.others).filter((e) => e.date < today).sort((a, b) => (a.date < b.date ? 1 : -1));
  else list = d.mine.concat(d.others).filter((e) => e.date >= today).sort((a, b) => ((a.date + a.startTime) < (b.date + b.startTime) ? -1 : 1));
  $('#events-list').innerHTML = list.length ? list.map(eventCard).join('')
    : `<div class="empty"><strong>${EXT.evView === 'mine' ? 'まだ登録したイベントはありません' : EXT.evView === 'past' ? '終わったイベントはありません' : 'これからのイベントはありません'}</strong>
       <p>「イベントを登録」から作るか、チラシの写真から読み取って登録できます。</p></div>`;
}

function findEvent(id) {
  const d = EXT.events;
  const all = d ? d.mine.concat(d.others) : [];
  return all.find((e) => e.id === id) || (EXT.pubEvents || []).find((e) => e.id === id);
}

function calendarUrl(e) {
  const day = (e.date || '').replace(/-/g, '');
  const hm = (t) => (t || '').replace(':', '').padStart(4, '0');
  let dates = `${day}/${day}`;
  if (e.startTime) {
    const end = e.endTime || `${String(Math.min(23, Number(e.startTime.split(':')[0]) + 2)).padStart(2, '0')}:${e.startTime.split(':')[1]}`;
    dates = `${day}T${hm(e.startTime)}00/${day}T${hm(end)}00`;
  } else {
    const d = parseYmd(e.date); d.setDate(d.getDate() + 1);
    dates = `${day}/${ymd(d).replace(/-/g, '')}`;
  }
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates, details: `${e.detail || ''}\n${shareUrl('event', e.id)}`, location: [e.place, e.address].filter(Boolean).join(' ') });
  return `https://calendar.google.com/calendar/render?${q}&ctz=Asia/Tokyo`;
}

function showEventDetail(e) {
  const mapQ = [e.place, e.address].filter(Boolean).join(' ');
  const who = e.mine && e.visibility === 'specified' ? shareTargetsText(e.shareTo) : '';
  openX(`${e.imageUrl ? `<figure class="dish"><img src="${esc(e.imageUrl)}" alt="${esc(e.title)}の写真"></figure>` : ''}
    <h2 class="sheet-title">${esc(e.title)}</h2>
    <div class="pills"><span class="pill pill-mint">${esc(eventDateText(e))}</span>${e.fee ? `<span class="pill">${esc(e.fee)}</span>` : ''}${e.capacity ? `<span class="pill">定員 ${esc(e.capacity)}</span>` : ''}${!e.mine && e.ownerNickname ? `<span class="pill pill-butter">${esc(e.ownerNickname)}さん</span>` : ''}</div>
    ${e.mine ? `<div class="vis-bar"><div class="vis-now">${visBadge(e.visibility)}${who ? `<span class="vis-who">${esc(who)}</span>` : ''}</div>
      <button type="button" class="btn btn-outline btn-small" data-x="vis-edit" data-kind="event" data-id="${esc(e.id)}">公開範囲を変える</button></div>` : ''}
    ${shareButtons('event', e.id, e.title, e.visibility)}
    <dl class="ev-dl">
      ${e.place ? `<dt>場所</dt><dd>${esc(e.place)}${e.address ? `<br><small>${esc(e.address)}</small>` : ''}${mapQ ? `<br><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQ)}" target="_blank" rel="noopener">地図で見る</a>` : ''}</dd>` : ''}
      ${e.contact ? `<dt>連絡先</dt><dd>${esc(e.contact)}</dd>` : ''}
      ${e.url ? `<dt>詳しく</dt><dd><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.url)}</a></dd>` : ''}
    </dl>
    ${e.detail ? `<section class="sec"><h3>内容 ${extSpeakTextButton(e.detail, '内容を読み上げる')}</h3><p class="ev-detail">${esc(e.detail).replace(/\n/g, '<br>')}</p></section>` : ''}
    <p class="hint">イベントへの参加・連絡・お金のやりとりは、主催者と参加者の当事者間でお願いします。</p>
    <div class="sheet-actions">
      <a class="btn btn-outline" href="${esc(calendarUrl(e))}" target="_blank" rel="noopener">Googleカレンダーに追加</a>
      ${e.mine ? `<button type="button" class="btn btn-outline" data-x="ev-edit" data-id="${esc(e.id)}">編集する</button>
      <button type="button" class="btn btn-danger-text" data-x="ev-delete" data-id="${esc(e.id)}">削除</button>` : ''}
    </div>`);
}

function openEventEditor(ev, image) {
  const e = Object.assign({ id: '', title: '', date: todayYmd(), startTime: '', endTime: '', place: '', address: '', fee: '', capacity: '', detail: '', contact: '', url: '' }, ev || {});
  const def = (state.settings && state.settings.shareDefaults && state.settings.shareDefaults.event) || 'private';
  const vis = e.visibility || def;
  EXT.evDraftImage = image || '';
  EXT.evDraftShareTo = e.shareTo || { groups: [], users: [] };
  const groups = EXT.groups || [];
  const f = (name, label, attrs = '') => `<div class="field"><label for="ev-${name}">${label}</label><input id="ev-${name}" name="${name}" value="${esc(e[name])}" ${attrs}></div>`;
  openX(`<h2 class="sheet-title">${e.id ? 'イベントを編集' : 'イベントを登録'}</h2>
    <form id="ev-form" class="form" novalidate>
      ${f('title', 'イベント名', 'maxlength="60" required data-voice')}
      <div class="cond-row">
        ${f('date', '日付', 'type="date" required')}
        ${f('startTime', '開始', 'type="time"')}
        ${f('endTime', '終了', 'type="time"')}
      </div>
      ${f('place', '場所', 'maxlength="80" data-voice')}
      ${f('address', '住所', 'maxlength="120"')}
      <div class="cond-row">${f('fee', '参加費', 'maxlength="40" placeholder="例：500円・持ち寄り"')}${f('capacity', '定員', 'maxlength="30"')}</div>
      <div class="field"><label for="ev-detail">内容・持ち物</label><textarea id="ev-detail" name="detail" rows="5" maxlength="2000" data-voice>${esc(e.detail)}</textarea></div>
      ${f('contact', '連絡先', 'maxlength="120" placeholder="例：LINEで〇〇まで"')}
      ${f('url', '詳しいページのURL', 'type="url" inputmode="url" placeholder="https://"')}
      <div class="field">
        <span class="field-label">写真</span>
        <div class="ev-img-prev">${image ? `<img src="${esc(image)}" alt="">` : e.imageUrl ? `<img src="${esc(e.imageUrl)}" alt="">` : '<span class="hint">なし</span>'}</div>
        <label class="btn btn-outline btn-small"><input type="file" accept="image/*" class="sr-only" id="ev-img"><span>写真を選ぶ</span></label>
        ${e.imageUrl || image ? '<label class="check"><input type="checkbox" name="removeImage"><span>写真を外す</span></label>' : ''}
      </div>
      <fieldset class="cond">
        <legend>公開範囲（初期値：${esc(VIS_SHORT[def])}）</legend>
        <div class="vis-options compact">${VIS_ORDER.map((v) => `<label class="vis-opt"><input type="radio" name="vis" value="${v}"${v === vis ? ' checked' : ''}><span><strong>${VIS_ICON[v]} ${esc(VIS_SHORT[v])}</strong></span></label>`).join('')}</div>
        <div class="vis-specified" ${vis === 'specified' ? '' : 'hidden'}>
          ${groups.length ? `<div class="chip-checks">${groups.map((g) => `<label class="chip-check"><input type="checkbox" name="g" value="${esc(g.id)}"${EXT.evDraftShareTo.groups.includes(g.id) ? ' checked' : ''}><span>${esc(g.name)}</span></label>`).join('')}</div>` : '<p class="hint">先に「設定 → 公開相手のグループ」でグループを作ってください。</p>'}
        </div>
      </fieldset>
      <p class="form-msg" role="alert"></p>
      <button type="submit" class="btn btn-primary btn-block">保存する</button>
    </form>`);
  const form = $('#ev-form');
  form.addEventListener('change', async (ev2) => {
    if (ev2.target.name === 'vis') $('.vis-specified', form).hidden = ev2.target.value !== 'specified';
    if (ev2.target.id === 'ev-img' && ev2.target.files[0]) {
      try {
        EXT.evDraftImage = await compressImage(ev2.target.files[0]);
        $('.ev-img-prev', form).innerHTML = `<img src="${esc(EXT.evDraftImage)}" alt="">`;
      } catch (err) { toast('写真を読み込めませんでした', 'error'); }
    }
  });
  form.addEventListener('submit', async (ev2) => {
    ev2.preventDefault();
    const data = {};
    ['title', 'date', 'startTime', 'endTime', 'place', 'address', 'fee', 'capacity', 'detail', 'contact', 'url'].forEach((k) => { data[k] = form[k].value.trim(); });
    if (!data.title) return formMsg(form, 'イベント名を入れてください');
    if (!data.date) return formMsg(form, '日付を入れてください');
    data.id = e.id;
    data.visibility = form.vis.value;
    data.shareTo = { groups: $$('input[name="g"]:checked', form).map((x) => x.value), users: EXT.evDraftShareTo.users || [] };
    if (data.visibility === 'specified' && !data.shareTo.groups.length && !data.shareTo.users.length) return formMsg(form, '公開する相手（グループ）を選んでください');
    const btn = $('[type="submit"]', form);
    setBusy(btn, true);
    try {
      const d = await api('saveEvent', { event: data, image: EXT.evDraftImage || undefined, removeImage: form.removeImage && form.removeImage.checked });
      closeX();
      toast('イベントを保存しました');
      await loadEvents();
      showEventDetail(d.event);
    } catch (err) {
      if (err.code !== 'AUTH') formMsg(form, err.message);
    } finally {
      setBusy(btn, false);
    }
  });
}

async function readEventPhotos(files) {
  const list = Array.from(files || []).slice(0, 3);
  if (!list.length) return;
  const stop = showLoading(['写真の文字を読んでいます…', 'イベントの内容を整理しています…']);
  try {
    const images = [];
    for (const f of list) images.push(await compressImage(f, 1600, 0.85));
    const d = await api('readEventImage', { images });
    stop();
    toast('写真から読み取りました。内容を確認して保存してください');
    openEventEditor(d.event, images[0]);
  } catch (err) {
    stop();
    if (err.code !== 'AUTH') toast(err.message, 'error');
  }
}

/* ========== 読み上げ（Gemini TTS → 使えないときは端末の読み上げ） ========== */

const TTS = { playing: false, token: 0, cache: new Map() };

/** 読み上げる文章から、指示のような前置きを取り除く（「〜で読み上げてください」などは声に出さない） */
function cleanSpeech(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[「『"]?[^。：:]{0,40}?(読み上げ|読んで|ナレーション|朗読|話して|言って)(て)?(ください|下さい|してください|して下さい)?[。：:、！!\s]*/, '');
  t = t.replace(/^(以下|次)の(文章|テキスト|内容)を?[^。：:]{0,20}[。：:]\s*/, '');
  return t.replace(/[#*_`>]/g, '').trim();
}

function extSpeakTextButton(text, label) {
  EXT.speakTexts = EXT.speakTexts || [];
  EXT.speakTexts.push(text);
  return `<button type="button" class="speak-btn" data-x="speak-text" data-i="${EXT.speakTexts.length - 1}" aria-label="${esc(label || '読み上げる')}">▶ 読み上げ</button>`;
}

function stopSpeaking() {
  TTS.token++;
  TTS.playing = false;
  const a = $('#tts-audio');
  a.pause();
  if (window.speechSynthesis) speechSynthesis.cancel();
  $$('.steps li.is-speaking').forEach((li) => li.classList.remove('is-speaking'));
  $$('[data-x="speak"], [data-x="speak-text"]').forEach((b) => { b.textContent = '▶ 読み上げ'; b.classList.remove('is-on'); });
}

async function fetchTts(text) {
  const p = voicePrefs();
  const key = `${p.voice}|${text}`;
  if (TTS.cache.has(key)) return TTS.cache.get(key);
  const promise = api('tts', { text, voice: p.voice }).then((d) => `data:${d.mime};base64,${d.audio}`);
  TTS.cache.set(key, promise);
  promise.catch(() => TTS.cache.delete(key));
  return promise;
}

function speakBrowser(text) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) { resolve(); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ja-JP';
    u.rate = voicePrefs().rate || 1;
    const ja = speechSynthesis.getVoices().find((v) => /ja/i.test(v.lang));
    if (ja) u.voice = ja;
    u.onend = resolve;
    u.onerror = resolve;
    speechSynthesis.speak(u);
  });
}

function playAudio(src, token) {
  return new Promise((resolve) => {
    const a = $('#tts-audio');
    let watch = null;
    const done = () => { clearInterval(watch); resolve(); };
    a.src = src;
    a.onended = done;
    a.onerror = done;
    a.play().catch(done);
    watch = setInterval(() => { if (TTS.token !== token) { a.pause(); done(); } }, 200);
  });
}

/** segments を順番に読み上げる。onStep(i) で読み上げ中の場所を知らせる */
async function speakSegments(segments, onStep, btn) {
  stopSpeaking();
  const token = ++TTS.token;
  TTS.playing = true;
  if (btn) { btn.textContent = '■ 止める'; btn.classList.add('is-on'); }
  let useGemini = voicePrefs().engine === 'gemini' && loggedIn();
  for (let i = 0; i < segments.length; i++) {
    if (TTS.token !== token) return;
    const text = cleanSpeech(segments[i]);
    if (!text) continue;
    if (onStep) onStep(i);
    if (useGemini) {
      try {
        const src = await fetchTts(text);
        if (i + 1 < segments.length) fetchTts(cleanSpeech(segments[i + 1])).catch(() => {}); // 次の音声を先に作っておく
        if (TTS.token !== token) return;
        await playAudio(src, token);
        continue;
      } catch (err) {
        if (err.code === 'AUTH') return;
        useGemini = false;
        toast('Geminiの読み上げが使えないため、端末の読み上げに切り替えます');
      }
    }
    if (TTS.token !== token) return;
    await speakBrowser(text);
  }
  if (TTS.token === token) stopSpeaking();
}

function speakRecipe(id, btn) {
  if (btn && btn.classList.contains('is-on')) { stopSpeaking(); return; }
  const item = state.recipes.get(id);
  if (!item) return;
  const r = item.recipe;
  const segs = [`${r.title}の作り方です。`].concat(r.steps.map((s, i) => `手順${i + 1}。${s}`));
  if (r.tips) segs.push(`コツ。${r.tips}`);
  const lis = $$('#recipe-dialog .steps li');
  speakSegments(segs, (i) => {
    lis.forEach((li) => li.classList.remove('is-speaking'));
    const li = lis[i - 1];
    if (li) { li.classList.add('is-speaking'); li.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }, btn);
}

/* ========== 音声入力（言葉の間が空いても止まりにくい） ========== */

const VOICE = { rec: null, target: null, active: false, base: '', finalText: '', lastHeard: 0, timer: null };

function attachVoiceButtons(root = document) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  $$('[data-voice]', root).forEach((el) => {
    if (el.dataset.voiceReady) return;
    el.dataset.voiceReady = '1';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mic-btn';
    btn.setAttribute('aria-label', '音声で入力');
    btn.innerHTML = '🎤';
    btn.addEventListener('click', () => toggleVoice(el, btn));
    if (el.tagName === 'TEXTAREA') {
      el.insertAdjacentElement('afterend', btn);
      btn.classList.add('mic-block');
      btn.innerHTML = '🎤 声で入力';
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'mic-wrap';
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(el);
      wrap.appendChild(btn);
    }
  });
}

function toggleVoice(el, btn) {
  if (VOICE.active && VOICE.target === el) { stopVoice(); return; }
  stopVoice();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SR();
  rec.lang = 'ja-JP';
  rec.continuous = true;        // 話し終わっても自動で終わらない
  rec.interimResults = true;    // 話している途中の文字も表示
  VOICE.rec = rec;
  VOICE.target = el;
  VOICE.btn = btn;
  VOICE.active = true;
  VOICE.base = el.dataset.voice === 'ingredients' ? '' : el.value;
  VOICE.finalText = '';
  VOICE.lastHeard = Date.now();
  btn.classList.add('is-on');
  if (!btn.classList.contains('mic-block')) btn.innerHTML = '■';
  else btn.innerHTML = '■ 聞き取りを終える';
  toast('聞き取っています。言葉の間が空いても大丈夫です。終わったらもう一度押してください');

  rec.onresult = (e) => {
    VOICE.lastHeard = Date.now();
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) {
        if (el.dataset.voice === 'ingredients') addIngredients(t.replace(/(と|や|、|。|\s)+/g, '、'));
        else VOICE.finalText += t;
      } else interim += t;
    }
    if (el.dataset.voice !== 'ingredients') {
      const sep = VOICE.base && !/\s$/.test(VOICE.base) ? (el.tagName === 'TEXTAREA' ? '\n' : ' ') : '';
      el.value = VOICE.base + sep + VOICE.finalText + interim;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      el.value = interim;
    }
  };
  // ブラウザは無音が続くと自動で止まるので、こちらで止めるまで聞き取りを再開する
  rec.onend = () => {
    if (!VOICE.active || VOICE.rec !== rec) return;
    if (Date.now() - VOICE.lastHeard > 120000) { stopVoice(); toast('2分間聞き取れなかったので終了しました'); return; }
    if (el.dataset.voice !== 'ingredients') { VOICE.base = el.value; VOICE.finalText = ''; }
    setTimeout(() => { try { if (VOICE.active && VOICE.rec === rec) rec.start(); } catch (err) { /* noop */ } }, 250);
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      stopVoice();
      toast('マイクが使えません。ブラウザの設定でマイクを許可してください', 'error');
    }
    // no-speech / aborted / network は onend で再開する
  };
  try { rec.start(); } catch (err) { stopVoice(); }
}

function stopVoice() {
  if (!VOICE.active) return;
  VOICE.active = false;
  try { VOICE.rec && VOICE.rec.stop(); } catch (e) { /* noop */ }
  if (VOICE.target && VOICE.target.dataset.voice === 'ingredients') VOICE.target.value = '';
  if (VOICE.btn) {
    VOICE.btn.classList.remove('is-on');
    VOICE.btn.innerHTML = VOICE.btn.classList.contains('mic-block') ? '🎤 声で入力' : '🎤';
  }
  VOICE.rec = null;
}

/* ========== 料理のふるさと（Google Earth / Earth Studio） ========== */

async function showPlace(id) {
  const item = state.recipes.get(id);
  if (!item) return;
  const stop = showLoading(['この料理のゆかりの地を探しています…']);
  try {
    const p = await api('dishPlace', { title: item.recipe.title, genre: item.recipe.genre });
    stop();
    const earth = `https://earth.google.com/web/@${p.lat},${p.lng},300a,2500d,35y,0h,65t,0r`;
    EXT.place = Object.assign({ title: item.recipe.title }, p);
    openX(`<h2 class="sheet-title">🌏 ${esc(item.recipe.title)}のふるさと</h2>
      <p class="place-name">${esc(p.place)}${p.region ? `（${esc(p.region)}）` : ''}</p>
      <p class="place-story">${esc(p.story)} ${extSpeakTextButton(p.story, 'ナレーションを聞く')}</p>
      <div class="sheet-actions">
        <a class="btn btn-primary" href="${esc(earth)}" target="_blank" rel="noopener">Google Earthで空から見る</a>
        <a class="btn btn-outline" href="https://earth.google.com/studio/" target="_blank" rel="noopener">Google Earth Studioを開く</a>
      </div>
      <section class="sec">
        <h3>Google Earth Studio で動画にする</h3>
        <ol class="howto">
          <li>「Google Earth Studioを開く」→ 新しいプロジェクト →「Quick Start」の「Orbit（周回）」を選ぶ</li>
          <li>場所の検索に <strong>${esc(p.place)}</strong> を入れるか、下の座標を貼り付ける</li>
          <li>書き出した動画（mp4）を GitHub のリポジトリに置き、config.js の BG_VIDEO_URL に書くと、ログイン画面の背景になります</li>
        </ol>
        <p class="coord">緯度 ${p.lat.toFixed(5)}　経度 ${p.lng.toFixed(5)}</p>
        <div class="sheet-actions">
          <button type="button" class="btn btn-outline btn-small" data-x="copy-coord">座標をコピー</button>
          <button type="button" class="btn btn-outline btn-small" data-x="place-kml">KMLを保存（Earth・Earth Studioに読み込み）</button>
        </div>
      </section>
      <p class="hint">場所と説明はAIが考えたものです。由来には諸説ある場合があります。</p>`);
  } catch (err) {
    stop();
    if (err.code !== 'AUTH') toast(err.message, 'error');
  }
}

function downloadPlaceKml() {
  const p = EXT.place;
  if (!p) return;
  const x = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${x(p.title)}のふるさと</name>
<Placemark><name>${x(p.place)}</name><description>${x(p.story)}</description>
<LookAt><longitude>${p.lng}</longitude><latitude>${p.lat}</latitude><altitude>0</altitude><heading>0</heading><tilt>65</tilt><range>2500</range></LookAt>
<Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark></Document></kml>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }));
  a.download = `${p.title.replace(/[\\/:*?"<>|&#']/g, '')}-furusato.kml`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function setupBgVideo() {
  const cfg = window.APP_CONFIG || {};
  const box = $('#bg-video');
  if (!box) return;
  if (cfg.BG_VIDEO_URL) {
    box.innerHTML = `<video src="${esc(cfg.BG_VIDEO_URL)}" autoplay muted loop playsinline></video>`;
    box.hidden = false;
  } else if (cfg.BG_VIDEO_DRIVE_ID) {
    box.innerHTML = `<iframe src="https://drive.google.com/file/d/${encodeURIComponent(cfg.BG_VIDEO_DRIVE_ID)}/preview" allow="autoplay" tabindex="-1" title="背景動画"></iframe>`;
    box.hidden = false;
  }
}

/* ========== 設定画面に足す部分 ========== */

function extRenderSettings() {
  renderGroupsBox();
  renderShareDefaults();
  renderVoiceSettings();
  renderCrawlStatus();
}

function renderVoiceSettings() {
  const box = $('#voice-settings');
  if (!box) return;
  const p = voicePrefs();
  const hasSR = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  box.innerHTML = `<div class="field">
      <label for="vs-engine">読み上げの方法</label>
      <select id="vs-engine" data-vs="engine">
        <option value="gemini"${p.engine === 'gemini' ? ' selected' : ''}>Gemini の声（自然な声・使えないときは端末の声）</option>
        <option value="browser"${p.engine === 'browser' ? ' selected' : ''}>端末の読み上げ（通信なし）</option>
      </select>
    </div>
    <div class="field">
      <label for="vs-voice">Gemini の声</label>
      <select id="vs-voice" data-vs="voice">${TTS_VOICES.map(([id, label]) => `<option value="${id}"${p.voice === id ? ' selected' : ''}>${esc(label)}（${id}）</option>`).join('')}</select>
    </div>
    <div class="field">
      <label for="vs-rate">端末の読み上げの速さ</label>
      <select id="vs-rate" data-vs="rate">${[[0.8, 'ゆっくり'], [1, 'ふつう'], [1.2, '少し速く']].map(([v, l]) => `<option value="${v}"${Number(p.rate) === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <button type="button" class="btn btn-outline btn-small" data-x="voice-test">試しに聞く</button>
    <p class="hint">${hasSR ? '🎤のボタンで声で入力できます。言葉の間が空いても聞き取りを続け、もう一度押すと終わります。' : 'このブラウザは音声入力に対応していません（Chrome・Safari・Edgeで使えます）。'}</p>`;
}

async function renderCrawlStatus() {
  const box = $('#crawl-status');
  if (!box) return;
  box.innerHTML = '<p class="hint">確認しています…</p>';
  try {
    const d = await api('crawlStatus');
    const pct = Math.min(100, Math.round((d.total / d.totalLimit) * 100));
    box.innerHTML = `<div class="crawl-meter"><span style="width:${pct}%"></span></div>
      <p class="hint">合計 ${d.total} / ${d.totalLimit}件・今日 ${d.today} / ${d.dailyLimit}件・${d.running ? '自動収集：動いています' : '自動収集：止まっています（管理者が GAS の setupCrawler() を実行すると始まります）'}</p>
      <button type="button" class="btn btn-outline btn-small" data-x="go-web">ネットのレシピを見る</button>`;
  } catch (err) {
    box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
  }
}

/* ========== 使い方・注意事項 ========== */

function showGuide() {
  openX(`<h2 class="sheet-title">使い方</h2>
    <div class="guide">
      <section><h3>🥕 つくる（残り物からレシピ）</h3>
        <ol><li>「冷蔵庫にあるもの」に食材を入れます（「、」で区切ると一度に入ります。🎤で声でも入れられます）</li>
        <li>家にある調味料・調理時間・ジャンル・人数を選びます</li>
        <li>「レシピを考えてもらう」を押すと、AIが3品提案します。料理を押すと作り方が開きます</li></ol></section>
      <section><h3>📷 写真から残り物を登録</h3>
        <p>「つくる」の「冷蔵庫・食材の写真から登録」で、冷蔵庫や野菜室、買ってきた食材の写真（4枚まで）を選ぶと、AIが食材を見つけます。チェックを入れて「冷蔵庫に入れる」を押すと登録されます。名前は直せます。</p></section>
      <section><h3>🗓️ 献立・買い物リスト</h3>
        <ol><li>「献立 → 家族・アレルギー」で食べる人とアレルギーを登録します</li>
        <li>「献立表」で日数と食事を選んで作ります。料理名を押すと作り方を作ります</li>
        <li>「買い物リスト」で期間を選ぶと、冷蔵庫にあるものを除いた買い物リストができます</li></ol></section>
      <section><h3>📥 取り込む</h3>
        <p>料理サイトのURL・メモの文章・料理本や手書きメモの写真から、材料と作り方を読み取って保存します。「まとめて」で一度に30件まで取り込めます。</p></section>
      <section><h3>📖 レシピ</h3>
        <p>作ったレシピ・取り込んだレシピが並びます。「みんなの」は会員が公開したレシピ、「ネット」は自動で集めたレシピ（材料と出典リンク）です。</p>
        <p>作り方の「▶ 読み上げ」で、手順を1つずつ声で読み上げます（料理中に画面を触らなくてOK）。</p></section>
      <section><h3>🖼️ 写真をまとめて登録（Excel）</h3>
        <ol><li>「レシピ → 写真をまとめて登録（Excel）」で、作った料理の写真を写真一覧に入れます（P001… の番号が付きます）</li>
        <li>「Excelを出力」で、レシピの一覧と写真一覧（写真付き）のExcelができます</li>
        <li>「レシピ」シートの黄色い「写真番号」欄に、付けたい写真の番号を選ぶか書いて保存します（外すときは「削除」）</li>
        <li>「書いたExcelを取り込む」で選び、確認して「登録する」を押すと、レシピに写真が付きます</li></ol></section>
      <section><h3>🔐 公開範囲と共有</h3>
        <ul><li><strong>🔒 非公開</strong>：自分だけ（献立・イベント・取り込んだレシピの初期値）</li>
        <li><strong>🌐 一般公開</strong>：ログインしていない人も見られます（自分で作ったレシピの初期値）</li>
        <li><strong>👥 会員に公開</strong>：ログインした会員なら誰でも</li>
        <li><strong>👪 指定した会員に公開</strong>：家族・友人など、選んだ人だけ</li></ul>
        <ol><li>「設定 → 公開相手のグループ」で「家族」「友人」などのグループを作り、相手のメールアドレスで会員を追加します</li>
        <li>レシピ・献立・イベントの「公開範囲を変える」で、誰に見せるかを選びます</li>
        <li>「LINEで送る」を押すと、LINEで相手を選んでリンクを送れます</li>
        <li>「レシピ → 公開の管理」で、すべての公開・非公開を一覧で確認し、まとめて変えられます</li></ol></section>
      <section><h3>📍 イベント</h3>
        <p>持ち寄り会・料理教室などを登録して知らせます。「写真から読み取って登録」を押すと、チラシや案内の写真からAIが日時・場所・内容を読み取ります（保存の前に確認・修正できます）。Googleカレンダーへの追加もできます。</p></section>
      <section><h3>🌏 料理のふるさと</h3>
        <p>レシピの「この料理のふるさと」で、料理のゆかりの地をGoogle Earthで空から見られます。ナレーションを聞いたり、Google Earth Studioで動画を作るための座標・KMLを保存したりできます。</p></section>
      <section><h3>⚙️ 設定</h3>
        <ul><li><strong>AIのモード</strong>：自動モード／日々の暮らしをサポート（Helium）／詳細な分析（Neon）／コードと複雑な作業（Carbon）</li>
        <li><strong>思考レベル</strong>：低（高速かつ効率的）／標準（バランスを取って詳しく）／高（徹底的に詳しく）</li>
        <li><strong>読み上げ</strong>：Geminiの声の種類、端末の読み上げへの切り替え</li>
        <li>パスワードの変更、ニックネームの変更、バージョン情報</li></ul></section>
      <section><h3>🔑 パスワード</h3>
        <p>会員登録するとメールで仮パスワードが届きます。最初のログインで自分のパスワードに変えてください。忘れたときは「パスワード再発行」で新しい仮パスワードが届きます。目のマークでパスワードの表示・非表示を切り替えられます。</p></section>
    </div>`);
}

function showTerms() {
  openX(`<h2 class="sheet-title">注意事項・免責事項</h2>
    <div class="guide terms">
      <section><h3>1. 注意事項</h3>
        <ul><li>アレルギー・持病・食事制限がある方は、材料と原材料表示を必ずご自身で確認してください。アプリのアレルギーチェックは目安で、すべてを見つけられるわけではありません。</li>
        <li>食材の鮮度・保存状態・加熱の具合は、調理する方がご自身で確認してください。特に肉・魚・卵は十分に加熱してください。</li>
        <li>乳児・高齢の方・妊娠中の方などに作る場合は、食材や調理法が適しているかをご自身で判断してください。</li></ul></section>
      <section><h3>2. 免責事項</h3>
        <ul><li>AI（Gemini）が作るレシピ・献立・読み取り結果・料理のゆかりの地の説明は、誤りを含むことがあります。内容の正確さ・安全性・完全性は保証しません。</li>
        <li>ネットから集めたレシピは、各サイトの公開情報（料理名・材料・出典リンク）です。内容は各サイトの責任で、作り方は出典のページでご確認ください。</li>
        <li>このサービスの利用、または利用できなかったことにより生じた損害について、運営者は責任を負いません。</li>
        <li>サービスの内容は予告なく変更・停止することがあります。</li></ul></section>
      <section><h3>3. 自己責任</h3>
        <ul><li>このサービスは個人が運営する無料のサービスです。ご自身の判断と責任でご利用ください。</li>
        <li>公開範囲の設定はご自身で確認してください。「一般公開」にしたものは、リンクを知っている誰でも見られます。</li>
        <li>サイトや本から取り込んだレシピには作った人の権利があります。公開する場合はご自身の責任でお願いします。</li></ul></section>
      <section><h3>4. 当事者間での問題解決</h3>
        <ul><li>会員どうし、イベントの主催者と参加者のあいだで起きたトラブル（参加・キャンセル・費用・事故・連絡など）は、当事者間で話し合って解決してください。運営者は仲裁しません。</li>
        <li>他の人を傷つける投稿、法令に反する投稿、営業・勧誘を目的とした利用は禁止します。運営者の判断で利用を停止することがあります。</li></ul></section>
      <section><h3>5. 個人情報</h3>
        <ul><li>メールアドレスはログイン・仮パスワードの送付・公開相手の検索（相手があなたのメールアドレスを知っている場合のみ）に使います。ほかの会員にメールアドレスは表示されません。</li>
        <li>登録したデータは運営者の Google ドライブ・スプレッドシートに保存されます。</li></ul></section>
    </div>`);
}

/* ========== v3.1 冷蔵庫・食材の写真から残り物を登録 ========== */

async function detectFridgePhotos(files) {
  const list = Array.from(files || []).slice(0, 4);
  if (!list.length) return;
  if (!loggedIn()) { toast('ログインすると使えます', 'error'); return; }
  const stop = showLoading(['写真の中の食材を探しています…', 'パッケージの文字を読んでいます…', '食材の名前をそろえています…']);
  try {
    const images = [];
    for (const f of list) images.push(await compressImage(f, 1600, 0.85));
    const d = await api('detectFridge', { images });
    stop();
    showDetected(d.items, images);
  } catch (err) {
    stop();
    if (err.code !== 'AUTH') toast(err.message, 'error');
  }
}

function showDetected(items, images) {
  const known = new Set(SEASONINGS);
  openX(`<h2 class="sheet-title">写真から見つかった食材</h2>
    <div class="det-photos">${images.map((src) => `<img src="${esc(src)}" alt="">`).join('')}</div>
    <p class="hint">冷蔵庫に入れるものにチェックを入れてください。名前は直せます。<span class="det-low">「低」</span>はAIが自信のないものです。</p>
    <form id="det-form" class="form" novalidate>
      <ul class="det-list">${items.map((x, i) => {
        const inFridge = state.ingredients.includes(x.name);
        const isSeason = x.kind === '調味料';
        const checked = !inFridge && !isSeason && x.confidence !== '低';
        return `<li class="det-row">
          <input type="checkbox" name="pick" value="${i}"${checked ? ' checked' : ''} aria-label="${esc(x.name)}を選ぶ">
          <input type="text" name="n${i}" value="${esc(x.name)}" maxlength="30" aria-label="食材の名前">
          <span class="det-meta">${isSeason ? '調味料' : ''}${x.amount ? ` ${esc(x.amount)}` : ''}${x.note ? ` ・${esc(x.note)}` : ''}
            ${x.confidence === '低' ? '<span class="det-low"> 自信：低</span>' : ''}${inFridge ? '<span class="det-in"> 登録済み</span>' : ''}</span>
        </li>`;
      }).join('')}</ul>
      ${items.some((x) => x.kind === '調味料') ? '<label class="check"><input type="checkbox" name="season" checked><span>チェックした調味料は「家にある調味料」に入れる（一覧にあるものだけ）</span></label>' : ''}
      <div class="sheet-actions">
        <button type="button" class="btn btn-text" data-x="det-all">すべて選ぶ</button>
        <button type="submit" class="btn btn-primary">冷蔵庫に入れる</button>
      </div>
    </form>`);
  const form = $('#det-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const picked = $$('input[name="pick"]:checked', form).map((c) => {
      const i = Number(c.value);
      return { item: items[i], name: (form[`n${i}`].value || '').trim().replace(/[、,]/g, ' ') };
    }).filter((x) => x.name);
    if (!picked.length) { formMsg(form, '1つ以上選んでください'); return; }
    const useSeason = form.season ? form.season.checked : false;
    const foods = picked.filter((x) => !(useSeason && x.item.kind === '調味料' && known.has(x.name)));
    const seasons = picked.filter((x) => useSeason && x.item.kind === '調味料' && known.has(x.name));
    const added = foods.length ? addIngredients(foods.map((x) => x.name).join('、')) : [];
    if (seasons.length) {
      seasons.forEach((x) => state.seasonings.add(x.name));
      state.seasoningsDirty = true;
      renderSeasonings();
      savePrefs();
    }
    closeX();
    toast(`冷蔵庫に${added.length}個入れました${seasons.length ? `・調味料を${seasons.length}個追加` : ''}`);
  });
}

/* ========== v3.1 写真一覧とExcelでレシピの写真をまとめて登録 ========== */

const PB = { photos: [], recipes: [], pairs: [], loading: false, sel: new Set(), lastIdx: -1 };
const PB_NUM_KEY = 'nokori.pbnumbering.v1';

function pbNumbering() {
  try { return localStorage.getItem(PB_NUM_KEY) || 'filename'; } catch (e) { return 'filename'; }
}

function photoNoText(n) { n = Number(n) || 0; return `P${n < 1000 ? String(n).padStart(3, '0') : n}`; }

function sortPbPhotos() { PB.photos.sort((a, b) => (a.n || 0) - (b.n || 0)); }

/** 料理名とファイル名の近さ（0〜1）。ファイル名の先頭の番号と拡張子は除いて、2文字ずつの重なりで比べる */
function nameSimilarity(title, fileName) {
  const norm = (t) => String(t || '').normalize('NFKC').toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '').replace(/^(?:p|no\.?|#)?\s*\d{1,4}(?=\D|$)/, '')
    .replace(/[\s_\-・、。,.()（）「」【】\[\]!！?？~〜]/g, '');
  const a = norm(title);
  const b = norm(fileName);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.includes(a) || a.includes(b)) return Math.min(a.length, b.length) >= 3 ? 0.9 : 0.5;
  const grams = (t) => { const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return 0;
  let hit = 0;
  ga.forEach((x) => { if (gb.has(x)) hit++; });
  return (2 * hit) / (ga.size + gb.size);
}

/** レシピごとに、いちばん似ている写真（0.5以上）を選ぶ */
function autoMatchPhotos(recipes) {
  const out = new Map();
  recipes.forEach((r) => {
    let best = null;
    let score = 0;
    PB.photos.forEach((p) => {
      const sc = nameSimilarity(r.title, p.fileName);
      if (sc > score) { score = sc; best = p; }
    });
    if (best && score >= 0.5) out.set(r.id, best.no);
  });
  return out;
}

function loadExcelJs() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    sc.onload = () => resolve(window.ExcelJS);
    sc.onerror = () => reject(new Error('Excelの部品を読み込めませんでした。通信状態を確認してください'));
    document.head.appendChild(sc);
  });
}

async function openPhotoBulk() {
  if (!loggedIn()) return;
  openX(`<h2 class="sheet-title">📷 写真をまとめて登録（Excel）</h2>
    <p class="sheet-summary">作った料理の写真をまとめて入れておき、Excelで「どのレシピにどの写真か」を書いて取り込むと、レシピに写真が付きます。</p>
    <section class="step-box">
      <h3><span class="step-no">1</span>写真一覧に写真を入れる</h3>
      <p class="hint">写真には P001・P002… の番号が付きます。一覧の写真は何度でも使えます（レシピにはコピーが付きます）。</p>
      <div class="field pb-numbering">
        <span class="field-label">番号の付け方</span>
        <div class="segmented" role="radiogroup" aria-label="番号の付け方">
          <label class="seg"><input type="radio" name="pbNumbering" value="filename"${pbNumbering() === 'filename' ? ' checked' : ''}><span>ファイル名の数字を使う</span></label>
          <label class="seg"><input type="radio" name="pbNumbering" value="seq"${pbNumbering() === 'seq' ? ' checked' : ''}><span>追加した順</span></label>
        </div>
        <p class="hint">「ファイル名の数字」：035_ワンパン焼きそば.jpg → <strong>P035</strong>、P12_鍋.png → P012。数字が無いファイルや、その番号がもう使われているときは空いている番号になります。</p>
      </div>
      <label class="btn btn-outline"><input type="file" accept="image/*" multiple class="sr-only" id="pb-upload"><span>写真を選んで追加</span></label>
      <button type="button" class="btn btn-text btn-small" data-x="pb-renumber">今ある写真の番号をファイル名から付け直す</button>
      <p class="progress-line" id="pb-progress" hidden></p>
      <div class="pb-tools" id="pb-tools">
        <button type="button" class="btn btn-outline btn-small" data-x="pb-sel" data-v="all">すべて選ぶ</button>
        <button type="button" class="btn btn-outline btn-small" data-x="pb-sel" data-v="used">使った写真を選ぶ</button>
        <button type="button" class="btn btn-outline btn-small" data-x="pb-sel" data-v="invert">選択を反転</button>
        <button type="button" class="btn btn-outline btn-small" data-x="pb-sel" data-v="none">選択を外す</button>
      </div>
      <p class="hint">Shift キーを押しながらチェックすると、その間の写真をまとめて選べます（スマホは写真を長押し）。</p>
      <div id="pb-photos" class="photo-grid"><p class="hint">読み込んでいます…</p></div>
      <div class="pb-delbar">
        <span id="pb-selcount">0枚を選択中</span>
        <button type="button" class="btn btn-danger btn-small" data-x="pb-delete" disabled>選んだ写真を一覧から削除</button>
      </div>
    </section>
    <section class="step-box">
      <h3><span class="step-no">2</span>Excelに出力して、写真番号を書く</h3>
      <div class="segmented" role="radiogroup" aria-label="出力するレシピ">
        <label class="seg"><input type="radio" name="pbScope" value="noimage" checked><span>写真がないレシピ</span></label>
        <label class="seg"><input type="radio" name="pbScope" value="all"><span>すべてのレシピ</span></label>
      </div>
      <label class="check"><input type="checkbox" id="pb-automatch" checked><span>ファイル名と料理名が似ている写真の番号を、写真番号の欄に自動で入れておく（Excelで確認・修正できます）</span></label>
      <p class="hint">「レシピ」シートの黄色い「写真番号」欄に、写真一覧の番号（例：P003）を選ぶか書きます。写真を外すときは「削除」と書きます。空欄のレシピは変わりません。</p>
      <button type="button" class="btn btn-primary" data-x="pb-export">Excelを出力</button>
    </section>
    <section class="step-box">
      <h3><span class="step-no">3</span>書いたExcelを取り込む</h3>
      <label class="btn btn-outline"><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="sr-only" id="pb-import"><span>Excelを選ぶ</span></label>
      <div id="pb-match"></div>
    </section>`);
  PB.sel.clear();
  PB.lastIdx = -1;
  try {
    const [ph, sl] = await Promise.all([api('listPhotos'), api('myShareList')]);
    PB.photos = ph.photos;
    sortPbPhotos();
    PB.recipes = sl.recipes;
    renderPbPhotos();
  } catch (err) {
    if (err.code !== 'AUTH') $('#pb-photos').innerHTML = `<p class="hint">${esc(err.message)}</p>`;
  }
}

function renderPbPhotos() {
  const box = $('#pb-photos');
  if (!box) return;
  box.innerHTML = PB.photos.length ? PB.photos.map((p, i) => `<div class="photo-cell" data-pb-cell="${i}">
      ${p.thumb ? `<img src="${esc(p.thumb)}" alt="${esc(p.no)}">` : '<div style="aspect-ratio:1;display:grid;place-items:center">📷</div>'}
      <span class="pno">${esc(p.no)}</span>${p.usedCount ? `<span class="pused">${p.usedCount}回</span>` : ''}
      <label><input type="checkbox" data-pb-del="${esc(p.id)}" data-i="${i}"${PB.sel.has(p.id) ? ' checked' : ''}><span>${esc(p.fileName)}</span></label>
    </div>`).join('') : '<p class="hint">まだ写真がありません。</p>';
  updatePbSel();
}

function updatePbSel() {
  PB.sel.forEach((id) => { if (!PB.photos.some((p) => p.id === id)) PB.sel.delete(id); });
  const c = $('#pb-selcount');
  if (c) c.textContent = `${PB.sel.size}枚を選択中（全${PB.photos.length}枚）`;
  const b = $('[data-x="pb-delete"]');
  if (b) { b.disabled = !PB.sel.size; b.textContent = PB.sel.size ? `選んだ${PB.sel.size}枚を一覧から削除` : '選んだ写真を一覧から削除'; }
  $$('[data-pb-del]').forEach((cb) => { cb.checked = PB.sel.has(cb.dataset.pbDel); });
}

function pbSelect(mode) {
  if (mode === 'all') PB.photos.forEach((p) => PB.sel.add(p.id));
  else if (mode === 'none') PB.sel.clear();
  else if (mode === 'used') { PB.sel.clear(); PB.photos.filter((p) => p.usedCount > 0).forEach((p) => PB.sel.add(p.id)); }
  else if (mode === 'invert') PB.photos.forEach((p) => (PB.sel.has(p.id) ? PB.sel.delete(p.id) : PB.sel.add(p.id)));
  PB.lastIdx = -1;
  updatePbSel();
}

/** チェック。Shift（スマホは長押し）でその間をまとめて */
function pbToggle(idx, checked, range) {
  if (range && PB.lastIdx >= 0) {
    const [a, b] = [Math.min(PB.lastIdx, idx), Math.max(PB.lastIdx, idx)];
    for (let i = a; i <= b; i++) { const p = PB.photos[i]; if (p) (checked ? PB.sel.add(p.id) : PB.sel.delete(p.id)); }
  } else {
    const p = PB.photos[idx];
    if (p) (checked ? PB.sel.add(p.id) : PB.sel.delete(p.id));
  }
  PB.lastIdx = idx;
  updatePbSel();
}

async function pbUpload(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  const prog = $('#pb-progress');
  prog.hidden = false;
  let done = 0;
  const conflicts = [];
  // ファイル名の順に追加する（番号の付き方が分かりやすいように）
  list.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }));
  try {
    for (let i = 0; i < list.length; i += 5) {
      const chunk = list.slice(i, i + 5);
      const photos = [];
      for (const f of chunk) {
        prog.textContent = `写真を準備しています… ${done + photos.length + 1} / ${list.length}`;
        photos.push({ name: f.name, image: await compressImage(f, 1280, 0.82), thumb: await compressImage(f, 200, 0.6) });
      }
      prog.textContent = `保存しています… ${done + photos.length} / ${list.length}`;
      const d = await api('uploadPhotos', { photos, numbering: pbNumbering() });
      PB.photos = PB.photos.concat(d.photos);
      (d.conflicts || []).forEach((c) => conflicts.push(c));
      done += photos.length;
      sortPbPhotos();
      renderPbPhotos();
    }
    prog.textContent = `${done}枚を写真一覧に入れました${conflicts.length ? `（${conflicts.length}枚は番号が重なったため空いている番号にしました：${conflicts.slice(0, 5).join('、')}${conflicts.length > 5 ? ' ほか' : ''}）` : ''}`;
  } catch (err) {
    if (err.code !== 'AUTH') { prog.textContent = `${done}枚まで入れました：${err.message}`; toast(err.message, 'error'); }
  }
}

async function pbRenumber(btn) {
  if (!PB.photos.length) { toast('写真一覧に写真がありません'); return; }
  if (!confirm('今ある写真の番号を、ファイル名の先頭の数字から付け直しますか？\n（035_xx.jpg → P035。数字が無い写真は今の番号のまま、重なるときは空いている番号）\n\n※前に出力したExcelの写真番号とは合わなくなるので、Excelは出力し直してください')) return;
  setBusy(btn, true);
  try {
    const d = await api('renumberPhotos', {});
    PB.photos = d.photos;
    PB.sel.clear();
    PB.lastIdx = -1;
    renderPbPhotos();
    toast(`${d.changed}枚の番号を付け直しました${d.conflicts.length ? `（${d.conflicts.length}枚は重なったため別の番号）` : ''}`);
    if (d.conflicts.length) {
      const prog = $('#pb-progress');
      prog.hidden = false;
      prog.textContent = `番号が重なった写真：${d.conflicts.slice(0, 8).join('、')}${d.conflicts.length > 8 ? ' ほか' : ''}`;
    }
  } catch (err) {
    if (err.code !== 'AUTH') toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
}

async function pbDelete() {
  const ids = [...PB.sel];
  if (!ids.length) { toast('削除する写真にチェックを入れてください'); return; }
  const all = ids.length === PB.photos.length;
  if (!confirm(`${all ? '写真一覧のすべて（' : ''}${ids.length}枚${all ? '）' : 'の写真'}を一覧から削除しますか？\n（レシピに付けた写真は消えません。削除した写真の番号は使えなくなります）`)) return;
  const btn = $('[data-x="pb-delete"]');
  setBusy(btn, true);
  let done = 0;
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      btn.textContent = `削除しています… ${done} / ${ids.length}`;
      await api('deletePhotos', { ids: chunk });
      done += chunk.length;
      PB.photos = PB.photos.filter((p) => !chunk.includes(p.id));
      chunk.forEach((id) => PB.sel.delete(id));
    }
    toast(`${done}枚を削除しました`);
  } catch (err) {
    if (err.code !== 'AUTH') toast(`${done}枚まで削除しました：${err.message}`, 'error');
  } finally {
    setBusy(btn, false);
    PB.lastIdx = -1;
    renderPbPhotos();
  }
}

async function pbExport() {
  const scopeEl = $('input[name="pbScope"]:checked');
  const scope = scopeEl ? scopeEl.value : 'noimage';
  const recipes = PB.recipes.filter((r) => scope === 'all' || !r.hasImage);
  if (!recipes.length) { toast(scope === 'all' ? 'レシピがありません' : '写真がないレシピはありません'); return; }
  if (!PB.photos.length && !confirm('写真一覧が空です。このまま出力しますか？（先に写真を入れると番号を選べます）')) return;
  const stop = showLoading(['Excelを作っています…']);
  try {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'のこりものレシピ';
    const head = { bold: true, color: { argb: 'FFFFFFFF' } };
    const headFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3F8467' } };

    const ws = wb.addWorksheet('レシピ', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'No', key: 'no', width: 6 },
      { header: '料理名', key: 'title', width: 38 },
      { header: '作成日', key: 'date', width: 12 },
      { header: '今の写真', key: 'has', width: 10 },
      { header: '写真番号（ここに記入）', key: 'photo', width: 22 },
      { header: 'レシピID（変更しないでください）', key: 'id', width: 34 },
    ];
    const auto = $('#pb-automatch') && $('#pb-automatch').checked ? autoMatchPhotos(recipes) : new Map();
    recipes.forEach((r, i) => ws.addRow({ no: i + 1, title: r.title, date: (r.date || '').slice(0, 10), has: r.hasImage ? 'あり' : 'なし', photo: auto.get(r.id) || '', id: r.id }));
    ws.getRow(1).eachCell((c) => { c.font = head; c.fill = headFill; c.alignment = { vertical: 'middle', wrapText: true }; });
    ws.getRow(1).height = 30;
    const lastPhotoRow = Math.max(2, PB.photos.length + 1);
    for (let r = 2; r <= recipes.length + 1; r++) {
      const c = ws.getCell(`E${r}`);
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF4C2' } };
      c.dataValidation = {
        type: 'list', allowBlank: true, formulae: [`'写真一覧'!$A$2:$A$${lastPhotoRow}`],
        showErrorMessage: false, showInputMessage: true, promptTitle: '写真番号', prompt: '写真一覧の番号（例：P003）。外すときは「削除」',
      };
      ws.getCell(`F${r}`).font = { color: { argb: 'FF888888' }, size: 9 };
    }

    const wp = wb.addWorksheet('写真一覧', { views: [{ state: 'frozen', ySplit: 1 }] });
    wp.columns = [
      { header: '写真番号', key: 'no', width: 12 },
      { header: '写真', key: 'img', width: 16 },
      { header: 'ファイル名', key: 'name', width: 36 },
      { header: '使った回数', key: 'used', width: 10 },
    ];
    wp.getRow(1).eachCell((c) => { c.font = head; c.fill = headFill; });
    PB.photos.forEach((p, i) => {
      const row = wp.addRow({ no: p.no, img: '', name: p.fileName, used: p.usedCount });
      row.height = 66;
      row.alignment = { vertical: 'middle' };
      row.getCell(1).font = { bold: true, size: 14 };
      const m = /^data:image\/(jpeg|png);base64,/.exec(p.thumb || '');
      if (m) {
        const id = wb.addImage({ base64: p.thumb, extension: m[1] === 'png' ? 'png' : 'jpeg' });
        wp.addImage(id, { tl: { col: 1.05, row: i + 1.05 }, ext: { width: 84, height: 84 }, editAs: 'oneCell' });
      }
    });

    const wh = wb.addWorksheet('使い方');
    wh.getColumn(1).width = 90;
    [
      '■ 写真をまとめて登録する手順',
      '1. 「写真一覧」シートで、料理の写真と番号（P001など）を確認します',
      '2. 「レシピ」シートの黄色い「写真番号」欄に、そのレシピに付けたい写真の番号を選ぶか書きます',
      '   ・写真を外したいときは「削除」と書きます　・空欄のレシピは変わりません　・同じ写真を何度使ってもかまいません',
      '3. 保存して、アプリの「写真をまとめて登録 → 3. 書いたExcelを取り込む」で選びます',
      '※「レシピID」の列は変えないでください。行の並べ替え・削除はかまいません。',
    ].forEach((t, i) => { const c = wh.getCell(`A${i + 1}`); c.value = t; if (!i) c.font = { bold: true, size: 13 }; });

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `nokorimono-photos-${todayYmd()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast(`${recipes.length}件のレシピをExcelに出力しました${auto.size ? `（${auto.size}件に写真番号を自動で入れました）` : ''}`);
  } catch (err) {
    toast(err.message || 'Excelを作れませんでした', 'error');
  } finally {
    stop();
  }
}

function cellText(cell) {
  if (!cell) return '';
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((x) => x.text).join('');
    if (v.result !== undefined) return String(v.result);
    if (v.text) return String(v.text);
  }
  return String(v);
}

async function pbImport(file) {
  if (!file) return;
  const box = $('#pb-match');
  box.innerHTML = '<p class="hint">読み込んでいます…</p>';
  try {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.getWorksheet('レシピ') || wb.worksheets[0];
    if (!ws) throw new Error('シートが見つかりません');
    let colId = 0;
    let colPhoto = 0;
    ws.getRow(1).eachCell((c, n) => {
      const t = cellText(c);
      if (/レシピID/.test(t)) colId = n;
      if (/写真番号/.test(t)) colPhoto = n;
    });
    if (!colId || !colPhoto) throw new Error('「レシピID」と「写真番号」の列が見つかりません。このアプリで出力したExcelを使ってください');
    const byId = new Map(PB.recipes.map((r) => [r.id, r]));
    const byNo = new Map(PB.photos.map((p) => [p.no, p]));
    const pairs = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const id = cellText(row.getCell(colId)).trim();
      let ph = cellText(row.getCell(colPhoto)).normalize('NFKC').trim().toUpperCase().replace(/^P?0*(\d{1,4})$/, (m, d) => photoNoText(d));
      if (!id || !ph) return;
      if (/^(削除|なし|×|DELETE)$/i.test(ph)) ph = '削除';
      pairs.push({ recipeId: id, photo: ph, recipe: byId.get(id), p: byNo.get(ph) });
    });
    PB.pairs = pairs;
    if (!pairs.length) { box.innerHTML = '<p class="hint">写真番号が書かれた行がありませんでした。</p>'; return; }
    const okN = pairs.filter((x) => x.recipe && (x.p || x.photo === '削除')).length;
    box.innerHTML = `<p class="hint">${pairs.length}件のうち、${okN}件を登録できます。内容を確かめて「登録する」を押してください。</p>
      <ul class="match-list">${pairs.map((x) => `<li>
        ${x.p && x.p.thumb ? `<img src="${esc(x.p.thumb)}" alt="">` : `<span class="noimg">${x.photo === '削除' ? '🗑️' : '？'}</span>`}
        <span class="m-title">${esc(x.recipe ? x.recipe.title : x.recipeId)}</span>
        <span class="m-no">${esc(x.photo)}</span>
        ${!x.recipe ? '<span class="m-err">レシピがありません</span>' : (!x.p && x.photo !== '削除') ? '<span class="m-err">写真番号がありません</span>' : ''}
      </li>`).join('')}</ul>
      <button type="button" class="btn btn-primary btn-block" data-x="pb-assign" ${okN ? '' : 'disabled'}>${okN}件のレシピに写真を登録する</button>`;
  } catch (err) {
    box.innerHTML = `<p class="hint">${esc(err.message || 'Excelを読み込めませんでした')}</p>`;
  }
}

async function pbAssign(btn) {
  const pairs = PB.pairs.filter((x) => x.recipe && (x.p || x.photo === '削除')).map((x) => ({ recipeId: x.recipeId, photo: x.photo }));
  if (!pairs.length) return;
  setBusy(btn, true);
  const results = [];
  try {
    for (let i = 0; i < pairs.length; i += 30) {
      btn.textContent = `登録しています… ${i} / ${pairs.length}`;
      const d = await api('assignPhotos', { pairs: pairs.slice(i, i + 30) });
      results.push(...d.results);
    }
  } catch (err) {
    if (err.code !== 'AUTH') toast(err.message, 'error');
  } finally {
    setBusy(btn, false);
  }
  results.forEach((r) => {
    if (!r.ok) return;
    const item = state.recipes.get(r.recipeId);
    if (item) item.imageUrl = r.removed ? '' : r.imageUrl;
    const row = PB.recipes.find((x) => x.id === r.recipeId);
    if (row) row.hasImage = !r.removed;
    const p = PB.photos.find((x) => x.no === r.no);
    if (p) p.usedCount++;
  });
  renderPbPhotos();
  const ok = results.filter((r) => r.ok).length;
  const ng = results.filter((r) => !r.ok);
  $('#pb-match').innerHTML = `<p class="m-ok">${ok}件のレシピに写真を登録しました${ng.length ? `（${ng.length}件はできませんでした）` : ''}</p>
    ${ng.length ? `<ul class="match-list">${ng.map((r) => `<li><span class="m-title">${esc(r.title || r.recipeId)}</span><span class="m-err">${esc(r.error || '')}</span></li>`).join('')}</ul>` : ''}`;
  toast(`${ok}件のレシピに写真を登録しました`);
  if (state.currentTab === 'recipes') renderRecipes();
}

function bindPhotoFeatures() {
  // 写真のチェック：クリック（Shift でその間をまとめて）
  document.addEventListener('click', (e) => {
    const cb = e.target.closest('input[data-pb-del]');
    if (!cb) return;
    if (PB.longPressed) { e.preventDefault(); PB.longPressed = false; return; }
    pbToggle(Number(cb.dataset.i), cb.checked, e.shiftKey);
  });
  // スマホ：写真を長押しすると、前にチェックした写真からここまでをまとめて選ぶ
  let lpTimer = null;
  document.addEventListener('pointerdown', (e) => {
    const cell = e.target.closest('[data-pb-cell]');
    if (!cell || e.pointerType === 'mouse') return;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      PB.longPressed = true;
      const idx = Number(cell.dataset.pbCell);
      if (PB.lastIdx < 0) PB.lastIdx = idx;
      pbToggle(idx, true, true);
      if (navigator.vibrate) navigator.vibrate(30);
      setTimeout(() => { PB.longPressed = false; }, 800);
    }, 550);
  });
  ['pointerup', 'pointercancel', 'pointermove'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (ev === 'pointermove' && (Math.abs(e.movementX) + Math.abs(e.movementY) < 6)) return;
    clearTimeout(lpTimer);
  }));
  // 写真をタップしても選べるように
  document.addEventListener('click', (e) => {
    const img = e.target.closest('[data-pb-cell] img, [data-pb-cell] .pno');
    if (!img || PB.longPressed) return;
    const idx = Number(img.closest('[data-pb-cell]').dataset.pbCell);
    const p = PB.photos[idx];
    if (p) pbToggle(idx, !PB.sel.has(p.id), e.shiftKey);
  });

  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'fridge-photo') { const f = t.files; await detectFridgePhotos(f); t.value = ''; }
    else if (t.id === 'pb-upload') { await pbUpload(t.files); t.value = ''; }
    else if (t.id === 'pb-import') { await pbImport(t.files[0]); t.value = ''; }
    else if (t.name === 'pbNumbering') { try { localStorage.setItem(PB_NUM_KEY, t.value); } catch (err) { /* noop */ } }
  });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-x]');
    if (!t) return;
    const x = t.dataset.x;
    if (x === 'photo-bulk') openPhotoBulk();
    else if (x === 'pb-delete') pbDelete();
    else if (x === 'pb-sel') pbSelect(t.dataset.v);
    else if (x === 'pb-renumber') pbRenumber(t);
    else if (x === 'pb-export') pbExport();
    else if (x === 'pb-assign') pbAssign(t);
    else if (x === 'det-all') $$('#det-form input[name="pick"]').forEach((c) => { c.checked = true; });
  });
}

/* ========== タブの切り替え（app.js の switchTab から呼ばれる） ========== */

function extOnTab(tab) {
  if (tab === 'events') loadEvents();
  if (tab === 'share') loadShareManage();
  stopVoice();
}

function extClear() {
  EXT.shared = { scope: '', q: null, items: [], offset: 0, hasMore: false, total: 0, loading: false };
  EXT.groups = null;
  EXT.events = null;
  EXT.share = null;
  EXT.smSel.clear();
  stopSpeaking();
  stopVoice();
}

/* ========== クリックなど（data-x） ========== */

function bindExt() {
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-x]');
    if (!t) return;
    const x = t.dataset.x;
    const id = t.dataset.id;

    if (x === 'x-close') { stopSpeaking(); closeX(); return; }
    if (x === 'guide') return showGuide();
    if (x === 'terms') return showTerms();
    if (x === 'public') return showPublic();
    if (x === 'to-login') { closeDialog(); closeX(); showView('auth'); setAuthTab('login'); return; }
    if (x === 'pub-tab') { EXT.pub.tab = t.dataset.v; return loadPublic(); }
    if (x === 'pub-more') return loadPublic(true);
    if (x === 'shared-more') return extLoadShared(state.recipeFilter, true);
    if (x === 'line') return shareLine(t.dataset.kind, id, t.dataset.title || '');
    if (x === 'os-share') return shareOs(t.dataset.kind, id, t.dataset.title || '');
    if (x === 'copy-link') return copyText(shareUrl(t.dataset.kind, id), 'リンクをコピーしました');
    if (x === 'share-manage') { closeX(); return openShareManage(); }
    if (x === 'sm-kind') { EXT.smKind = t.dataset.v; EXT.smFilter = 'all'; EXT.smSel.clear(); return renderShareManage(); }
    if (x === 'sm-bulk') {
      const kind = EXT.smKind.replace(/s$/, '');
      const ids = [...EXT.smSel];
      return openVisibilityEditor({ kind, ids, visibility: 'private', onSaved: (v, to) => { syncVisibility(kind, ids, v, to); EXT.smSel.clear(); renderShareManage(); } });
    }
    if (x === 'vis-edit') {
      const kind = t.dataset.kind;
      let cur = {};
      if (kind === 'recipe') cur = state.recipes.get(id) || {};
      else if (kind === 'menu') cur = state.menuList.find((m) => m.id === id) || {};
      else cur = findEvent(id) || {};
      const title = kind === 'recipe' ? (cur.recipe && cur.recipe.title) : cur.title;
      return openVisibilityEditor({
        kind, ids: [id], title, visibility: cur.visibility, shareTo: cur.shareTo,
        onSaved: (v, to) => {
          syncVisibility(kind, [id], v, to);
          if (kind === 'recipe') refreshAll(id);
          if (kind === 'menu' && state.currentTab === 'menu') renderMenuPanel();
          if (kind === 'event') { renderEvents(); const ev = findEvent(id); if (ev) showEventDetail(ev); }
        },
      });
    }
    if (x === 'group-new') return openGroupEditor(null);
    if (x === 'group-edit') {
      const g = (EXT.groups || []).find((y) => y.id === id);
      return openGroupEditor(g);
    }
    if (x === 'grp-add') return groupAddMember();
    if (x === 'grp-remove') {
      const { g, render } = EXT.groupDraft;
      g.name = $('#grp-name').value;
      g.members.splice(Number(t.dataset.i), 1);
      return render();
    }
    if (x === 'grp-delete') {
      const { g } = EXT.groupDraft;
      if (!confirm(`グループ「${g.name}」を削除しますか？\nこのグループに公開していたものは、グループの人から見えなくなります。`)) return;
      try { await api('deleteGroup', { id: g.id }); closeX(); EXT.groups = null; renderGroupsBox(); toast('グループを削除しました'); } catch (err) { if (err.code !== 'AUTH') toast(err.message, 'error'); }
      return;
    }
    if (x === 'speak') return speakRecipe(id, t);
    if (x === 'speak-text') {
      if (t.classList.contains('is-on')) return stopSpeaking();
      const text = (EXT.speakTexts || [])[Number(t.dataset.i)] || '';
      return speakSegments(text.split(/(?<=[。！？\n])/).filter((s) => s.trim()), null, t);
    }
    if (x === 'voice-test') return speakSegments(['こんにちは。のこりものレシピです。今日も冷蔵庫の残り物で、おいしいごはんを作りましょう。'], null, t);
    if (x === 'place') return showPlace(id);
    if (x === 'place-kml') return downloadPlaceKml();
    if (x === 'copy-coord') return copyText(`${EXT.place.lat},${EXT.place.lng}`, '座標をコピーしました');
    if (x === 'go-web') {
      switchTab('recipes');
      const r = $('input[name="recipeFilter"][value="web"]');
      if (r) { r.checked = true; state.recipeFilter = 'web'; loadRecipes(); }
      return;
    }
    if (x === 'copy-shared' || x === 'web-to-mine') {
      const stop = showLoading(x === 'web-to-mine' ? ['材料から作り方を考えています…', '手順をまとめています…'] : ['保存しています…']);
      try {
        const d = await api(x === 'web-to-mine' ? 'webRecipeToMine' : 'copySharedRecipe', { recipeId: id, useFamilyAvoid: hasFamilyRules() });
        cacheRecipe(d.recipe);
        if (state.loaded.history) state.history.unshift(d.recipe.id);
        toast('自分のレシピに保存しました（非公開）');
        openRecipe(d.recipe.id);
      } catch (err) {
        if (err.code !== 'AUTH') toast(err.message, 'error');
      } finally {
        stop();
      }
      return;
    }
    if (x === 'ev-view') { EXT.evView = t.dataset.v; return renderEvents(); }
    if (x === 'event-new') { await ensureGroups().catch(() => []); return openEventEditor(null); }
    if (x === 'ev-open') { const ev = findEvent(id); if (ev) showEventDetail(ev); return; }
    if (x === 'ev-edit') { const ev = findEvent(id); await ensureGroups().catch(() => []); if (ev) openEventEditor(ev); return; }
    if (x === 'ev-delete') {
      const ev = findEvent(id);
      if (!ev || !confirm(`イベント「${ev.title}」を削除しますか？`)) return;
      try { await api('deleteEvent', { id }); closeX(); toast('イベントを削除しました'); loadEvents(); } catch (err) { if (err.code !== 'AUTH') toast(err.message, 'error'); }
      return;
    }
    if (x === 'open-menu') {
      try { const d = await api('getShared', { kind: 'menu', id }); showSharedMenu(d.menu); } catch (err) { toast(err.message, 'error'); }
    }
  });

  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'ev-photo-read') { await readEventPhotos(t.files); t.value = ''; return; }
    if (t.name === 'smFilter') { EXT.smFilter = t.value; renderShareManage(); return; }
    if (t.dataset.smId) { if (t.checked) EXT.smSel.add(t.dataset.smId); else EXT.smSel.delete(t.dataset.smId); renderShareManage(); return; }
    if (t.dataset.smAll !== undefined) {
      const all = EXT.share[EXT.smKind] || [];
      const list = EXT.smFilter === 'all' ? all : all.filter((x) => x.visibility === EXT.smFilter);
      list.forEach((x) => (t.checked ? EXT.smSel.add(x.id) : EXT.smSel.delete(x.id)));
      renderShareManage();
      return;
    }
    if (t.dataset.smVis) return quickSetVisibility(t.dataset.smVis, t.value);
    if (t.dataset.def) {
      const def = Object.assign({ recipe: 'public', imported: 'private', menu: 'private', event: 'private' }, state.settings.shareDefaults || {});
      def[t.dataset.def] = t.value;
      try {
        const d = await api('saveSettings', { shareDefaults: def });
        state.settings.shareDefaults = d.settings.shareDefaults;
        toast('公開範囲の初期値を保存しました');
      } catch (err) { if (err.code !== 'AUTH') toast(err.message, 'error'); }
      return;
    }
    if (t.dataset.vs) {
      const p = voicePrefs();
      p[t.dataset.vs] = t.dataset.vs === 'rate' ? Number(t.value) : t.value;
      saveVoicePrefs(p);
      TTS.cache.clear();
      toast('読み上げの設定を保存しました');
    }
  });

  let pubTimer = null;
  $('#pub-search').addEventListener('input', (e) => {
    clearTimeout(pubTimer);
    pubTimer = setTimeout(() => { EXT.pub.q = e.target.value.trim(); loadPublic(); }, 300);
  });

  $('#x-dialog').addEventListener('click', (e) => { if (e.target.id === 'x-dialog') { stopSpeaking(); closeX(); } });
  $('#x-dialog').addEventListener('close', () => { stopSpeaking(); stopVoice(); });
  $('#recipe-dialog').addEventListener('close', () => stopSpeaking());
}

/* ========== 起動（app.js の init のあとに動く） ========== */

function extInit() {
  bindExt();
  bindPhotoFeatures();
  setupBgVideo();
  attachVoiceButtons();
  const link = readShareParams();
  if (link) {
    if (!loggedIn()) showPublic();
    openSharedLink(link);
  }

  // ログインしたら、保留中の共有リンクを開く
  const origEnter = window.enterApp;
  window.enterApp = function () {
    origEnter();
    if (!loggedIn()) return;
    ensureGroups().catch(() => {}); // 「指定した会員」の相手の名前を表示するため
    if (EXT.pendingLink) openSharedLink(EXT.pendingLink);
  };
  if (loggedIn()) ensureGroups().catch(() => {});
}

document.addEventListener('DOMContentLoaded', extInit);
