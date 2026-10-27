import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';
import { getFirestore, collection, doc, onSnapshot, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';

const app = initializeApp({
  apiKey: 'REDACTED_FIREBASE_WEB_API_KEY',
  authDomain: 'firebase-project-id.firebaseapp.com',
  projectId: 'firebase-project-id',
  storageBucket: 'firebase-project-id.firebasestorage.app',
  messagingSenderId: 'REDACTED_FIREBASE_SENDER_ID',
  appId: 'REDACTED_FIREBASE_WEB_APP_ID'
});
const auth = getAuth(app), db = getFirestore(app);
const state = { user: null, admin: false, readReady: false, error: '', authError: '', count: 0, busy: false, vocalCount: 0, vocalMissing: 0, vocalSync: '', packCount: 0, packSync: '' };
let stopAdmin = null, stopSongs = null, latestSongs = [], vocalBackfillAttempted = false, sourceImportAttempted = false;
const emit = () => {window.KTV_APP.setCloudState({ ...state });if(window.KTVGetVocal)Promise.resolve().then(maybeFillVocals);if(window.KTV_SOURCE_SONGS)Promise.resolve().then(maybeImportSourcePack);};
export function explain(error) {
  const code = error?.code || '';
  if (code.includes('permission-denied')) return '尚未取得雲端權限，請確認 Firestore 規則與管理者名單。';
  if (code.includes('not-found') || code.includes('failed-precondition')) return '請確認已建立 Firestore 的 (default) 資料庫並啟用 API。';
  if (code.includes('unauthorized-domain')) return '請在 Firebase Authentication 加入授權網域 jessieyueh.github.io。';
  if (code.includes('popup-blocked')) return '登入視窗被阻擋，請允許此網站開啟彈出視窗。';
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) return '登入已取消。';
  if (code.includes('operation-not-allowed')) return '請在 Firebase Authentication 啟用 Google 登入。';
  if (code.includes('unavailable') || code.includes('network-request-failed')) return '目前無法連線，請確認網路後重試。';
  return error?.message || '雲端操作失敗，請稍後重試。';
}
function watchAdmin(user) {
  stopAdmin?.(); stopAdmin = null;
  state.admin = false; state.authError = '';
  if (user) stopAdmin = onSnapshot(doc(db, 'admins', user.uid), snapshot => {
    state.admin = snapshot.exists() && snapshot.data().enabled === true; state.authError = ''; emit();
  }, error => { state.admin = false; state.authError = explain(error); emit(); });
}
function watchSongs() {
  stopSongs?.();
  state.error = ''; state.readReady = false; emit();
  stopSongs = onSnapshot(collection(db, 'songs'), { includeMetadataChanges: true }, snapshot => {
    // Only show confirmed server data; pending writes are not reported as a completed sync.
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    const songs = snapshot.docs.map(d => ({ ...d.data(), _cloudId: d.id }))
      .filter(s => typeof s.title === 'string' && typeof s.artist === 'string')
      .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title, 'zh-Hant'));
    latestSongs=songs;state.packCount=(window.KTV_SOURCE_SONGS||[]).filter(p=>songs.some(s=>s._cloudId===p._cloudId&&s.videoId!=='21f7PU0eQgk')).length;state.vocalCount=songs.filter(s=>/^[\w-]{11}$/.test(s.vocalId||'')).length;state.vocalMissing=songs.filter(s=>!s.vocalId&&window.KTVGetVocal?.(s)).length;
    state.readReady = true; state.count = songs.length; state.error = '';
    window.KTV_APP.setCloudSongs(songs); emit();
  }, error => { state.readReady = false; state.error = explain(error); emit(); });
}
onAuthStateChanged(auth, user => {
  state.user = user ? { uid: user.uid, email: user.email || '', name: user.displayName || '' } : null;
  state.admin = false; state.authError = ''; vocalBackfillAttempted=false;sourceImportAttempted=false; emit();
  watchAdmin(user);
  // Permission-denied listeners are terminal; reattach after a new sign-in.
  watchSongs();
}, error => { state.authError = explain(error); emit(); });
function requireAdmin() {
  if (!auth.currentUser || !state.admin) throw new Error('請先登入已授權的管理帳號。');
  if (!navigator.onLine || !state.readReady) throw new Error('雲端歌本尚未連線，請稍後重試。');
}
function clean(song) {
  const result = { title: String(song.title || '').trim(), artist: String(song.artist || '未知歌手').trim(), lang: ['台語', '國語', '其他'].includes(song.lang) ? song.lang : '其他', videoId: song.videoId || '', vocalId: song.vocalId || '' };
  if (!result.title || result.title.length > 100 || !result.artist || result.artist.length > 100 || !/^(?:[\w-]{11})?$/.test(result.videoId) || !/^(?:[\w-]{11})?$/.test(result.vocalId)) throw new Error('歌曲資料格式有誤。');
  return result;
}
function idFor(song) {
  return song._cloudId || (song.videoId ? 'yt_' + song.videoId : 'song_' + encodeURIComponent(song.title + '|' + song.artist));
}
async function upsertMany(items, onlyMissing = false) {
  requireAdmin();
  if (state.busy) throw new Error('正在儲存歌曲，請稍候。');
  // One atomic transaction per operation: read all documents before writing.
  // Keep imports bounded and report a useful error rather than partially importing a large list.
  const entries = [...new Map(items.map(item => { const data = clean(item); return [idFor({ ...item, ...data }), data]; })).entries()];
  if (!entries.length) return 0;
  if (entries.length > 100) throw new Error('每次最多匯入 100 首，請分批加入。');
  state.busy = true; emit();
  try {
    const uid = auth.currentUser.uid;
    return await runTransaction(db, async tx => {
      const refs = entries.map(([id]) => doc(db, 'songs', id));
      const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
      let count = 0;
      entries.forEach(([, data], i) => {
        if (onlyMissing && snapshots[i].exists()) return;
        tx.set(refs[i], {
          ...data,
          order: snapshots[i].exists() ? (snapshots[i].data().order ?? Date.now()) : Date.now() + i,
          createdAt: snapshots[i].exists() ? snapshots[i].data().createdAt : serverTimestamp(),
          createdBy: snapshots[i].exists() ? snapshots[i].data().createdBy : uid,
          updatedAt: serverTimestamp(), updatedBy: uid
        });
        count++;
      });
      return count;
    });
  } finally { state.busy = false; emit(); }
}
async function fillVocals() {
  requireAdmin();
  if(state.busy)throw new Error('正在儲存歌曲，請稍候。');
  const ids=latestSongs.filter(s=>!s.vocalId&&window.KTVGetVocal?.(s)).map(s=>s._cloudId);
  if(!ids.length)return 0;
  state.busy=true;state.vocalSync='正在將原唱設定補寫到雲端…';emit();
  try {
    const uid=auth.currentUser.uid;
    const count=await runTransaction(db,async tx=>{
      const refs=ids.map(id=>doc(db,'songs',id));
      const snapshots=await Promise.all(refs.map(ref=>tx.get(ref)));
      let count=0;
      snapshots.forEach((snapshot,i)=>{
        if(!snapshot.exists())return;
        const song=snapshot.data();
        if(song.vocalId)return;
        const vocalId=window.KTVGetVocal?.(song);
        if(!/^[\w-]{11}$/.test(vocalId||''))return;
        tx.update(refs[i],{vocalId,updatedAt:serverTimestamp(),updatedBy:uid});count++;
      });
      return count;
    });
    state.vocalSync='原唱設定已補寫到雲端：'+count+' 首。';return count;
  } catch(error) {
    state.vocalSync='原唱尚未寫入雲端：'+explain(error);throw error;
  } finally {state.busy=false;emit();}
}
async function maybeFillVocals(){
  if(vocalBackfillAttempted||!state.admin||!state.readReady||state.busy)return;
  vocalBackfillAttempted=true;
  if(state.vocalMissing)try{await fillVocals();}catch{ /* Status is shown in the cloud songbook; retry remains available. */ }
}
async function importSourcePack(){
  requireAdmin();
  if(state.busy)throw new Error('正在儲存歌曲，請稍候。');
  sourceImportAttempted=true;
  const pack=window.KTV_SOURCE_SONGS||[];
  state.busy=true;state.packSync='正在更新 14 首獨立伴唱影片…';emit();
  try{
    const uid=auth.currentUser.uid;
    const count=await runTransaction(db,async tx=>{
      const refs=pack.map(s=>doc(db,'songs',s._cloudId));
      const snapshots=await Promise.all(refs.map(ref=>tx.get(ref)));
      let count=0;
      snapshots.forEach((snapshot,i)=>{
        if(!snapshot.exists()){
          tx.set(refs[i],{...clean(pack[i]),order:Date.now()+i,createdAt:serverTimestamp(),createdBy:uid,updatedAt:serverTimestamp(),updatedBy:uid});count++;return;
        }
        const song={...snapshot.data(),_cloudId:pack[i]._cloudId};
        const next=window.KTVSourceReplacement?.(song);
        if(!next)return;
        const patch={videoId:next.videoId,updatedAt:serverTimestamp(),updatedBy:uid};
        if(song.artist==='豪聲唱片合輯')patch.artist=next.artist;
        tx.update(refs[i],patch);count++;
      });return count;
    });
    state.packSync='獨立伴唱影片已更新到雲端：'+count+' 首。';return count;
  }catch(error){state.packSync='獨立影片尚未寫入雲端：'+explain(error);throw error;}
  finally{state.busy=false;emit();}
}

async function maybeImportSourcePack(){
  if(sourceImportAttempted||!state.admin||!state.readReady||state.busy)return;
  try{await importSourcePack();}catch{ /* The retry button remains available. */ }
}
window.KTV_CLOUD = {
  login: () => signInWithPopup(auth, new GoogleAuthProvider()),
  logout: () => signOut(auth),
  retry: () => { watchAdmin(auth.currentUser); watchSongs(); },
  upsert: song => upsertMany([song]),
  importSongs: songs => upsertMany(songs, true),
  saveBatch: songs => upsertMany(songs),
  fillVocals,
  importSourcePack,
  explain
};
emit();
window.addEventListener('online', () => { watchSongs(); });
window.addEventListener('offline', emit);

setTimeout(() => { if (!state.readReady && !state.error) { state.error = '雲端尚未回應，請確認已建立 Firestore 資料庫及發布安全規則，再按重新連線。'; emit(); } }, 15000);
