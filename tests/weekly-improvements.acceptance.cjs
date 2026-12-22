const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const html = read('index.html');
const flush = () => new Promise(setImmediate);
const song = { _cloudId:'yt_AbCde123456', title:'驗收歌曲', artist:'驗收歌手', lang:'台語', videoId:'AbCde123456', vocalId:'' };

function setup(t) {
  const dom = new JSDOM(html, { url:'http://localhost/', runScripts:'outside-only' });
  const { window } = dom;
  t.after(() => window.close());
  window.scrollTo = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  const played = [];
  window.KTVPlayback = class {
    stop() {}
    play(id) { played.push(id); }
  };
  for (const file of ['favorites.js','catalog-sort.js','stroke-sort.js','ost-2026.js','mandarin-song-pack.js','qrcode.js']) {
    window.eval(read(file));
  }
  window.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
  const get = id => window.document.getElementById(id);
  const click = id => get(id).click();
  const input = (id, value) => {
    get(id).value = value;
    get(id).dispatchEvent(new window.Event('input', { bubbles:true }));
  };
  const submit = id => get(id).dispatchEvent(new window.Event('submit', { bubbles:true, cancelable:true }));
  const state = { admin:true, access:true, authReady:true, readReady:true, user:{ uid:'manager' }, devices:[] };
  const setState = (patch = {}) => window.KTV_APP.setCloudState({ ...state, ...patch });
  const setSongs = songs => window.KTV_APP.setCloudSongs(songs);
  window.KTV_CLOUD = { explain:error => error.message };
  setState();
  return { window, get, click, input, submit, setState, setSongs, played };
}

test('editor previews three offsets and retains manual review without deciding from duration', async t => {
  const { window, get, click, input, submit, setSongs } = setup(t);
  const saved = [];
  window.KTV_CLOUD.upsert = async item => saved.push(item);
  click('addBtn');
  input('titleInput', song.title);
  input('artistInput', song.artist);
  input('videoInput', song.videoId);
  input('candidateDuration', '240');
  for (const [button, seconds] of [['preview25',60], ['preview50',120], ['preview75',180]]) {
    click(button);
    const preview = get('editorPreview');
    assert.equal(preview.hidden, false);
    assert.equal(new URL(preview.src).searchParams.get('start'), String(seconds));
    assert.equal(get('verifyLyrics').value, '待驗證');
  }
  input('referenceDuration', '225');
  assert.doesNotMatch(get('durationWarning').textContent, /超過 15 秒/);
  input('referenceDuration', '224');
  assert.match(get('durationWarning').textContent, /超過 15 秒/);
  assert.equal(get('verifyContent').value, '待驗證');
  input('verifyLyrics', '已核對');
  input('verifyContent', '已核對');
  input('verifyEmbed', '已通過');
  input('verifyNotes', '驗收備註');
  submit('songForm');
  await flush();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].verification.notes, '驗收備註');
  setSongs([{ ...song, ...saved[0] }]);
  const edit = get('songList').querySelector('button.adminOnly');
  assert.ok(edit);
  edit.click();
  assert.equal(get('verifyLyrics').value, '已核對');
  assert.equal(get('verifyContent').value, '已核對');
  assert.equal(get('verifyEmbed').value, '已通過');
  assert.equal(get('verifyNotes').value, '驗收備註');
});

test('quick add compares variants, uses three search presets and saves the chosen language', async t => {
  const { window, get, click, input, submit, setSongs, played } = setup(t);
  const saved = [], searches = [];
  window.KTV_CLOUD.upsert = async item => saved.push(item);
  window.open = url => searches.push(new URL(url).searchParams.get('search_query'));
  setSongs([song]);
  [...get('filters').querySelectorAll('button')].find(button => button.textContent === '台語').click();
  input('search', '歌本沒有的歌曲');
  const quick = get('songList').querySelector('.findOnline button');
  assert.ok(quick);
  quick.click();
  assert.equal(get('quickLang').value, '台語');
  input('quickTitle', song.title);
  input('quickArtist', song.artist);
  for (const [preset, suffix] of [['mv','官方 MV 中文字幕'], ['lyrics','官方 歌詞版 Lyrics'], ['full','完整歌曲 歌詞']]) {
    input('quickSearchType', preset);
    click('openSearchBtn');
    assert.equal(searches.at(-1), `${song.title} ${song.artist} ${suffix}`);
  }
  input('quickLang', '其他');
  input('quickVideo', 'https://www.youtube.com/shorts/ZyXwv654321');
  assert.equal(get('quickShortsWarning').hidden, false);
  const confirmations = [];
  window.confirm = message => { confirmations.push(message); return false; };
  submit('quickForm');
  await flush();
  assert.match(confirmations.at(-1), /Shorts/);
  assert.equal(saved.length, 0);

  input('quickVideo', 'https://www.youtube.com/watch?v=ZyXwv654321');
  assert.equal(get('quickShortsWarning').hidden, true);
  submit('quickForm');
  await flush();
  assert.match(confirmations.at(-1), /同名同歌手/);
  assert.deepEqual([...get('quickDuplicate').querySelectorAll('a')].map(link => new URL(link.href).searchParams.get('v')), [song.videoId, 'ZyXwv654321']);
  assert.equal(saved.length, 0);
  window.confirm = () => true;
  submit('quickForm');
  await flush();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].lang, '其他');
  assert.deepEqual(played, ['ZyXwv654321']);
});

test('batch checks Shorts in both video columns, preserving the form on cancel', async t => {
  const { window, get, click, input } = setup(t);
  const saved = [], confirmations = [];
  window.KTV_CLOUD.saveBatch = async items => saved.push(items);
  window.confirm = message => { confirmations.push(message); return false; };
  const shorts = 'https://www.youtube.com/shorts/ZyXwv654321';
  const standard = 'https://youtu.be/AbCde123456';
  for (const videos of [[shorts], [standard, shorts]]) {
    const row = [song.title, song.artist, song.lang, ...videos].join('\t');
    click('batchBtn');
    input('batchText', row);
    click('saveBatch');
    await flush();
    assert.match(confirmations.at(-1), /Shorts/);
    assert.equal(get('batchText').value, row);
    assert.equal(get('batchDialog').open, true);
    assert.equal(saved.length, 0);
  }
  assert.equal(confirmations.length, 2);
  input('batchText', [song.title, song.artist, song.lang, standard].join('\t'));
  click('saveBatch');
  await flush();
  assert.equal(confirmations.length, 2);
  assert.equal(saved[0][0].videoId, song.videoId);
  assert.equal(get('batchDialog').open, false);
});

test('deleted-song restore is available to the administrator and sends the original record', async t => {
  const { window, get, click, setState } = setup(t);
  const restored = [];
  window.KTV_CLOUD.restoreSong = async record => restored.push(record);
  window.confirm = () => true;
  setState({ admin:false, deletedSongs:[song] });
  click('deletedBtn');
  assert.equal(get('deletedDialog').open, false);
  setState({ deletedSongs:[song] });
  click('deletedBtn');
  assert.equal(get('deletedDialog').open, true);
  get('deletedList').querySelector('button').click();
  await flush();
  assert.deepEqual(restored, [song]);
});
