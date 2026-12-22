const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('OST import uses existing admin API; only server snapshot populates catalog and revocation clears it',async()=>{
  const {JSDOM}=require('jsdom');
  const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const dom=new JSDOM(html,{url:'https://example.test/ktv/',runScripts:'outside-only'});
  const {window}=dom;
  const get=id=>window.document.getElementById(id);
  const imports=[];
  window.KTVPlayback=class{stop(){}};
  window.KTVSortSongs=s=>s;
  window.KTVStrokeCount=()=>0;
  try{
    for(const file of ['ost-2026.js','mandarin-song-pack.js'])window.eval(fs.readFileSync(path.join(root,file),'utf8'));
    window.eval(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    const state={admin:true,access:true,readReady:true,authReady:true,user:{uid:'manager'},devices:[],busy:false,count:0};
    window.KTV_APP.setCloudState(state);
    const chip=get('ostCategory');assert.ok(chip);chip.click();
    assert.equal(get('importOST').hidden,false);assert.equal([...get('songList').children].some(e=>e.className==='song'),false);
    window.KTV_CLOUD={importSongs:async items=>{imports.push(items);return items.length;}};
    await get('importOST').onclick();assert.equal(imports[0][0].videoId,'PJQGy005Ylg');
    assert.equal([...get('songList').children].some(e=>e.className==='song'),false,'no optimistic cloud catalog');
    window.KTV_APP.setCloudSongs([{...imports[0][0],_cloudId:'yt_PJQGy005Ylg'}]);
    assert.equal([...get('songList').children].filter(e=>e.className==='song').length,1);assert.equal(get('importOST').hidden,false);
    window.KTV_APP.setCloudSongs(imports[0].map(s=>({...s,_cloudId:'yt_'+s.videoId})));
    assert.equal([...get('songList').children].filter(e=>e.className==='song').length,8);assert.equal(get('importOST').hidden,true);
    window.KTV_APP.setCloudSongs([]);window.KTV_APP.setCloudState({...state,admin:false,access:false,user:null});
    assert.equal(get('ktvMain').hidden,true);assert.equal(get('importOST').hidden,true);
  }finally{window.close();}
});
