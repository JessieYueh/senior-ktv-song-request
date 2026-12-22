const {JSDOM}=require('jsdom'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
(async()=>{
const base=path.join(__dirname,'..'),html=fs.readFileSync(path.join(base,'index.html'),'utf8');const dom=new JSDOM(html,{url:'https://jessieyueh.github.io/senior-ktv-song-request/',runScripts:'outside-only'}),w=dom.window,d=w.document,played=[],commands=[],added=[],resumes=[];
const htmlDescriptor=Object.getOwnPropertyDescriptor(w.Element.prototype,'innerHTML');
Object.defineProperty(w.Element.prototype,'innerHTML',{...htmlDescriptor,set(){throw Error('App must not write dynamic HTML');}});
w.scrollTo=()=>{};w.confirm=()=>true;w.HTMLElement.prototype.scrollIntoView=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
w.KTVPlayback=class{constructor(){this.ready=true;}play(id){played.push(id);}stop(){}resume(){resumes.push(true);}setPaused(){}toggle(){return true;}};
for(const name of ['favorites.js','catalog-sort.js','stroke-sort.js','ost-2026.js','mandarin-song-pack.js','qrcode.js'])w.eval(fs.readFileSync(path.join(base,name),'utf8'));
w.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
const songs=[{_cloudId:'s1',title:'一剪梅',artist:'費玉清',lang:'國語',videoId:'obiNJajbHdw',vocalId:'e9U249EPq_M'},{_cloudId:'s2',title:'家後',artist:'江蕙',lang:'台語',videoId:'W35whQb6wE4',vocalId:'SnEko_SIf3U'}];
w.KTV_CLOUD={roomContext:()=>({}),explain:e=>e.message};w.KTV_APP.setCloudSongs(songs);w.KTV_APP.setCloudState({access:true,readReady:true,authReady:true,admin:false,user:{uid:'device',anonymous:true},count:2});
const flush=()=>new Promise(r=>setImmediate(r)),click=id=>d.getElementById(id).click(),choose=title=>[...d.querySelectorAll('#songList .song')].find(el=>el.querySelector('.songTitle').textContent===title).querySelector('button').click();
class FakeRoom{constructor(_,cb){this.cb=cb;w.testRoom=this;}emit(){this.id=this.s.id;this.cb.onState(this.s); }async leave(){this.s={mode:'local',id:'',entries:[],waiting:[]};this.emit();}async create(){this.s={mode:'tv',id:'12345678',host:true,armed:false,entries:[],waiting:[],room:{version:0,currentEntry:'',vocal:false,paused:false,leaseUntil:{toMillis:()=>Date.now()+45000}}};this.emit();}async join(id,mode){this.s={mode,id,host:mode==='tv',armed:false,entries:[{id:'e1',songId:'s1',status:'playing'}],waiting:[],room:{version:1,currentEntry:'e1',vocal:false,paused:false,leaseUntil:{toMillis:()=>Date.now()+45000}}};this.emit();}arm(){this.s.armed=true;this.s.entries=[{id:'e1',songId:'s1',status:'playing'}];this.s.room.currentEntry='e1';this.s.room.version=1;this.emit();}async enqueue(items){added.push(...items);return items.length;}async command(kind){commands.push(kind);}async editEntry(){}async advance(){}}
w.KTVRoomClient=FakeRoom;w.KTV_ROOM_READY();
choose('一剪梅');await flush();choose('家後');await flush();assert.equal(played.length,1);assert.equal(d.getElementById('queueCount').textContent,'1');click('nextBtn');assert.ok(d.getElementById('nextDialog').open);click('confirmNext');assert.equal(played.length,2);assert.equal(d.getElementById('currentTitle').textContent,'家後');
click('roomJoinBtn');d.getElementById('roomInput').value='12345678';click('roomJoinPhone');await flush();const count=played.length;assert.ok(d.body.classList.contains('remoteMode'));choose('家後');await flush();assert.equal(added.length,1);assert.equal(played.length,count,'phone must never load video');click('playBtn');click('replayBtn');click('nextBtn');click('confirmNext');await flush();assert.equal(commands.join(','),'pause,replay,next');assert.equal(played.length,count);
click('roomLocalBtn');await flush();assert.ok(!d.body.classList.contains('remoteMode'));choose('一剪梅');await flush();assert.equal(played.length,count+1,'original local playback survives leaving room');
click('roomCreateBtn');await flush();assert.ok(!d.getElementById('roomArm').hidden);assert.equal(played.length,count+1,'TV waits for start gesture');w.KTV_APP.setCloudSongs([]);click('roomArm');await flush();assert.equal(played.length,count+1);w.KTV_APP.setCloudSongs(songs);await flush();assert.equal(played.length,count+2,'late catalog must start current room video without changing room version');const roomSvg=d.getElementById('roomQR').querySelector('svg');
assert.ok(roomSvg);assert.equal(roomSvg.namespaceURI,'http://www.w3.org/2000/svg');
assert.ok(roomSvg.querySelector('path').getAttribute('d').startsWith('M4,4'));
const shareLink=new URL(d.getElementById('roomLink').href);assert.equal(shareLink.origin,w.location.origin);
assert.equal(shareLink.searchParams.get('room'),'12345678');assert.equal(shareLink.searchParams.get('mode'),'remote');
const resumeCount=resumes.length;click('playBtn');assert.equal(resumes.length,resumeCount+1,'TV tap starts local media synchronously without awaiting cloud');await flush();assert.equal(commands.at(-1),'resume');assert.ok(!d.getElementById('retryVideoBtn').hidden);click('retryVideoBtn');assert.equal(played.length,count+3,'TV can reload a failed embed without changing queue');
const beforeHeartbeat=played.length;w.testRoom.emit();assert.equal(played.length,beforeHeartbeat,'room metadata changes must not restart song');
w.KTV_APP.setCloudState({access:false,readReady:false,authReady:true,admin:false,user:{uid:'device',anonymous:true},count:0});await flush();assert.ok(d.getElementById('ktvMain').hidden);assert.equal(d.getElementById('queueCount').textContent,'0');assert.ok(!d.body.classList.contains('tvMode'));
assert.ok(!d.getElementById('roomLink').hasAttribute('href'));assert.equal(d.getElementById('roomQR').children.length,0);
assert.ok(d.getElementById('filters').textContent.includes('國語'));console.log('PASS local/phone/TV UI flows, no phone playback, QR, mode switching, no heartbeat replay, access revocation');
Object.defineProperty(w.Element.prototype,'innerHTML',htmlDescriptor); // jsdom clears <body> during shutdown.
dom.window.close();
})().catch(e=>{console.error(e);process.exitCode=1;});

