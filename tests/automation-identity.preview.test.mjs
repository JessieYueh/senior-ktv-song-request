import { before, after, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { previewRules } from './automation-identity.preview.mjs';

const provider = 'oidc.ktv-automation';
const uid = 'demo-importer';
const subject = 'demo-oidc-subject';
const aclPath = 'automationAccess/songImport';
const epoch = () => Math.floor(Date.now() / 1000);
const fixture = (videoId, who=uid) => ({
  title: 'Emulator synthetic title', artist: 'Emulator synthetic artist', lang: '國語',
  videoId, vocalId: '', order: 1,
  createdAt: serverTimestamp(), createdBy: who, updatedAt: serverTimestamp(), updatedBy: who,
  verification: { lyrics:'已核對', content:'已核對', embedding:'已通過',
    referenceDuration:240, videoDuration:240, durationSource:'Synthetic emulator reference',
    notes:'Emulator fixture only', checkedAt:serverTimestamp() }
});
let env;
function session(who=uid, signInProvider=provider, identity=subject, time=epoch()) {
  return env.authenticatedContext(who, {
    auth_time:time, firebase:{sign_in_provider:signInProvider, identities:{[provider]:[identity]}}
  }).firestore();
}
async function seedAcl(enabled=true) {
  await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),aclPath),{enabled,uid,subject}));
}
before(async()=>{
  env = await initializeTestEnvironment({
    projectId:'demo-ktv-ci',
    firestore:{host:'127.0.0.1',port:8088,rules:previewRules()}
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore(), t=Timestamp.now();
    const sample={...fixture('AAAAAAAAAAA','demo-admin'),createdAt:t,updatedAt:t,
      verification:{...fixture('AAAAAAAAAAA').verification,checkedAt:t}};
    await setDoc(doc(db,'songs/yt_AAAAAAAAAAA'),sample);
    await setDoc(doc(db,'admins/demo-admin'),{enabled:true});
    await setDoc(doc(db,'devices/demo-family'),{enabled:true,label:'Demo',createdAt:t,approvedAt:t});
    await setDoc(doc(db,'favoriteLists/demo-list'),{name:'Demo only'});
    await setDoc(doc(db,'rooms/abcdef01'),{hostUid:'demo-family'});
    await setDoc(doc(db,'rooms/abcdef01/queue/demo'),{songId:'yt_AAAAAAAAAAA'});
    await setDoc(doc(db,'rooms/abcdef01/commands/demo'),{kind:'pause'});
  });
});
after(async()=>{await env?.cleanup();});
test('preview fails closed until enabled by a console-managed ACL',async()=>{
  const db=session();
  await assertFails(getDocs(collection(db,'songs')));
  await assertFails(setDoc(doc(db,'songs/yt_BBBBBBBBBBB'),fixture('BBBBBBBBBBB')));
  await seedAcl(false);
  await assertFails(getDocs(collection(db,'songs')));
  await assertFails(setDoc(doc(db,'songs/yt_BBBBBBBBBBB'),fixture('BBBBBBBBBBB')));
  await seedAcl();
});
test('only exact UID, OIDC provider, subject and recent auth may read songs',async()=>{
  const allowed=session();
  await assertSucceeds(getDocs(collection(allowed,'songs')));
  await assertSucceeds(getDoc(doc(allowed,'songs/yt_AAAAAAAAAAA')));
  for (const db of [
    session('wrong-uid'), session(uid,'google.com'), session(uid,'anonymous'),
    session(uid,provider,'wrong-subject'), session(uid,provider,subject,epoch()-601),
    session(uid,provider,subject,epoch()+3600), env.unauthenticatedContext().firestore()
  ]) {
    await assertFails(getDocs(collection(db,'songs')));
    await assertFails(setDoc(doc(db,'songs/yt_BBBBBBBBBBB'),fixture('BBBBBBBBBBB')));
  }
});
test('importer can create and read back a fully verified new song only',async()=>{
  const db=session(), id='yt_BBBBBBBBBBB', row=fixture('BBBBBBBBBBB');
  await assertSucceeds(setDoc(doc(db,'songs',id),row));
  await assertSucceeds(getDoc(doc(db,'songs',id)));
  await assertFails(setDoc(doc(db,'songs',id),row));
  await assertFails(updateDoc(doc(db,'songs',id),{title:'overwritten',updatedAt:serverTimestamp(),updatedBy:uid}));
  await assertFails(deleteDoc(doc(db,'songs',id)));
  await assertFails(updateDoc(doc(db,'songs/yt_AAAAAAAAAAA'),{removed:true,updatedAt:serverTimestamp(),updatedBy:uid}));
});
test('rejects invalid IDs, incomplete verification, unchecked content, bad audit fields and deleted songs',async()=>{
  const db=session(), row=fixture('CCCCCCCCCCC');
  for (const [id,data] of [
    ['wrong-id',row],
    ['yt_CCCCCCCCCCC',{...row,videoId:''}],
    ['yt_CCCCCCCCCCC',{...row,vocalId:'DDDDDDDDDDD'}],
    ['yt_CCCCCCCCCCC',{...row,removed:false}],
    ['yt_CCCCCCCCCCC',{...row,createdBy:'demo-admin'}],
    ['yt_CCCCCCCCCCC',{...row,updatedBy:'demo-admin'}],
    ['yt_CCCCCCCCCCC',{...row,unexpected:'not allowed'}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,lyrics:'待驗證'}}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,content:'待驗證'}}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,embedding:'無法內嵌'}}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,videoDuration:0}}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,durationSource:''}}],
    ['yt_CCCCCCCCCCC',{...row,verification:{...row.verification,checkedAt:Timestamp.fromMillis(0)}}]
  ]) await assertFails(setDoc(doc(db,'songs',id),data));
  const {verification,...withoutVerification}=row;
  await assertFails(setDoc(doc(db,'songs/yt_CCCCCCCCCCC'),withoutVerification));
});
test('importer cannot access family collections, administrative ACL, or rooms',async()=>{
  const db=session();
  for (const path of ['admins/demo-admin','devices/demo-family','favoriteLists/demo-list',
    'rooms/abcdef01','rooms/abcdef01/queue/demo','rooms/abcdef01/commands/demo',aclPath]) {
    await assertFails(getDoc(doc(db,path)));
    await assertFails(setDoc(doc(db,path),{enabled:true}));
    await assertFails(deleteDoc(doc(db,path)));
  }
  for (const path of ['admins','devices','favoriteLists','rooms','automationAccess'])
    await assertFails(getDocs(collection(db,path)));
  await assertFails(setDoc(doc(db,'admins',uid),{enabled:true}));
  await assertFails(setDoc(doc(db,'devices',uid),{enabled:true}));
});
test('existing family and admin rules still allow original intended operations',async()=>{
  await assertSucceeds(getDocs(collection(session('demo-family','anonymous'),'songs')));
  await assertFails(setDoc(doc(session('demo-family','anonymous'),'songs/yt_EEEEEEEEEEE'),fixture('EEEEEEEEEEE','demo-family')));
  const admin=session('demo-admin','google.com');
  await assertSucceeds(getDocs(collection(admin,'songs')));
  await assertSucceeds(getDocs(collection(admin,'devices')));
  await assertSucceeds(setDoc(doc(admin,'songs/yt_EEEEEEEEEEE'),fixture('EEEEEEEEEEE','demo-admin')));
  await assertFails(setDoc(doc(admin,aclPath),{enabled:true,uid:'demo-admin',subject}));
});
test('revoking the importer ACL blocks a previously valid session immediately',async()=>{
  await seedAcl(false);
  await assertFails(getDocs(collection(session(),'songs')));
  await assertFails(setDoc(doc(session(),'songs/yt_FFFFFFFFFFF'),fixture('FFFFFFFFFFF')));
});
test('unchanged production rules reject every proposed automation access, regardless of ACL',async()=>{
  const original=await initializeTestEnvironment({
    projectId:'demo-ktv-ci-original',
    firestore:{host:'127.0.0.1',port:8088,rules:readFileSync('firestore.rules','utf8')}
  });
  try{
    await original.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),aclPath),{enabled:true,uid,subject}));
    const db=original.authenticatedContext(uid,{auth_time:epoch(),firebase:{sign_in_provider:provider,identities:{[provider]:[subject]}}}).firestore();
    await assertFails(getDocs(collection(db,'songs')));
    await assertFails(setDoc(doc(db,'songs/yt_BBBBBBBBBBB'),fixture('BBBBBBBBBBB')));
  }finally{await original.cleanup();}
});
