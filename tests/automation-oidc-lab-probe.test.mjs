import test from 'node:test';
import assert from 'node:assert/strict';
import {probe} from './automation-oidc-lab-probe.mjs';
const now=1800000000, project='ktv-oidc-lab-demo', root='https://'+project+'.firebaseapp.com';
const env={KTV_OIDC_LAB_PROJECT:project,KTV_OIDC_LAB_CONFIRM:project,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REF:'refs/heads/automation-identity-policy-preview',GITHUB_REPOSITORY_ID:'123',GITHUB_REPOSITORY:'synthetic/repo',GITHUB_WORKFLOW_REF:'synthetic/repo/.github/workflows/lab.yml@refs/heads/automation-identity-policy-preview',ACTIONS_ID_TOKEN_REQUEST_URL:'https://pipelines.actions.githubusercontent.com/token?x=1',ACTIONS_ID_TOKEN_REQUEST_TOKEN:'synthetic-request-token'};
const jwt=x=>'e30.'+Buffer.from(JSON.stringify(x)).toString('base64url')+'.synthetic';
const baseGithub={iss:'https://token.actions.githubusercontent.com',aud:root+'/ktv-oidc-lab',ref:env.GITHUB_REF,repository_id:'123',repository:env.GITHUB_REPOSITORY,workflow_ref:env.GITHUB_WORKFLOW_REF,event_name:'workflow_dispatch',sub:'synthetic-subject',iat:now-10,exp:now+290};
const baseFirebase={iss:'https://securetoken.google.com/'+project,aud:project,sub:'synthetic-uid',auth_time:now-2,iat:now-1,exp:now+3599,firebase:{sign_in_provider:'oidc.ktv-automation',identities:{'oidc.ktv-automation':['synthetic-subject']}}};
const config={projectId:project,authDomain:project+'.firebaseapp.com',apiKey:'synthetic_public_web_config_value'};
const response=(data,status=200)=>({ok:status===200,status,json:async()=>data});
function mock({conf=config,gh=baseGithub,fb=baseFirebase,authStatus=200,fireStatus=403,fireError='PERMISSION_DENIED'}={}){
 const calls=[];
 const fetcher=async (url,init)=>{
   calls.push({url,init});
   if(url===root+'/__/firebase/init.json')return response(conf);
   if(url.startsWith('https://pipelines.actions.githubusercontent.com/'))return response({value:jwt(gh)});
   if(url.startsWith('https://identitytoolkit.googleapis.com/'))return response({idToken:jwt(fb),localId:'synthetic-uid',refreshToken:'do-not-log'},authStatus);
   if(url.startsWith('https://firestore.googleapis.com/'))return response({error:{status:fireError}},fireStatus);
   throw Error('unexpected destination');
 };
 return {calls,fetcher};
}
test('rejects any non-lab or unconfirmed project before network access',async()=>{
 const {calls,fetcher}=mock();
 for(const project of ['production-project','ktv-oidc-lab-','https://not-a-project']) await assert.rejects(probe({...env,KTV_OIDC_LAB_PROJECT:project},fetcher,now),/SANDBOX_PROJECT_REQUIRED/);
 await assert.rejects(probe({...env,KTV_OIDC_LAB_CONFIRM:'different'},fetcher,now),/SANDBOX_CONFIRMATION_REQUIRED/);
 assert.equal(calls.length,0);
});
test('rejects PR execution and untrusted token destinations before network access',async()=>{
 const {calls,fetcher}=mock();
 await assert.rejects(probe({...env,GITHUB_EVENT_NAME:'pull_request'},fetcher,now),/MANUAL_PREVIEW_WORKFLOW_REQUIRED/);
 await assert.rejects(probe({...env,ACTIONS_ID_TOKEN_REQUEST_URL:'https://pipelines.actions.githubusercontent.com.attacker.test/token'},fetcher,now),/INVALID_GITHUB_TOKEN_ENDPOINT/);
 assert.equal(calls.length,0);
});
test('rejects a different Firebase web config without requesting OIDC',async()=>{
 const {calls,fetcher}=mock({conf:{...config,projectId:'other-project'}});
 await assert.rejects(probe(env,fetcher,now),/SANDBOX_CONFIG_MISMATCH/);
 assert.equal(calls.length,1);
});
test('rejects mismatched upstream subject context and expired credentials before exchange',async()=>{
 for(const gh of [{...baseGithub,aud:'wrong'},{...baseGithub,repository_id:'987'},{...baseGithub,ref:'refs/heads/main'},{...baseGithub,workflow_ref:'wrong'},{...baseGithub,exp:now-1}]){
  const {calls,fetcher}=mock({gh});
  await assert.rejects(probe(env,fetcher,now),/GITHUB_OIDC_CLAIMS_MISMATCH/);
  assert.equal(calls.length,2);
 }
});
test('exchange failure and wrong Firebase identity both fail closed',async()=>{
 for(const [options,expected] of [[{authStatus:400},/FIREBASE_OIDC_EXCHANGE_FAILED/],[{fb:{...baseFirebase,aud:'not-sandbox'}},/FIREBASE_OIDC_CLAIMS_MISMATCH/],[{fb:{...baseFirebase,firebase:{sign_in_provider:'google.com'}}},/FIREBASE_OIDC_CLAIMS_MISMATCH/]]){
  const {calls,fetcher}=mock(options);
  await assert.rejects(probe(env,fetcher,now),expected);
  assert.equal(calls.length,3);
 }
});
test('requires real permission denial, not just inaccessible endpoint',async()=>{
 for(const opts of [{fireStatus:200},{fireStatus:404},{fireStatus:403,fireError:'UNAVAILABLE'}]){
  const {fetcher}=mock(opts);
  await assert.rejects(probe(env,fetcher,now),/SANDBOX_EXPECTED_DENIAL_NOT_PROVEN/);
 }
});
test('synthetic successful exchange reports only fixed status and makes no Firestore writes',async()=>{
 const {calls,fetcher}=mock();
 const result=await probe(env,fetcher,now);
 assert.deepEqual(result,{sandboxConfig:'pass',githubClaims:'pass',firebaseExchange:'pass',firebaseClaims:'pass',defaultSongReadDenied:'pass',productionWrites:0});
 assert.equal(calls.length,4);
 assert.equal(calls[3].init.method,undefined);
 assert.ok(calls.every(x=>x.init.redirect==='error'));
 const output=JSON.stringify(result);
 for(const secret of ['synthetic-request-token','do-not-log','synthetic-uid','synthetic-subject',config.apiKey]) assert.ok(!output.includes(secret));
});
