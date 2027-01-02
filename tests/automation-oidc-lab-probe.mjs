// Standalone sandbox-only OIDC compatibility probe. No production access or writes.
// All credentials are ephemeral in process memory. Never log request/response data.
import { pathToFileURL } from 'node:url';

const PROVIDER = 'oidc.ktv-automation';
const ISSUER = 'https://token.actions.githubusercontent.com';
const PREVIEW_REF = 'refs/heads/automation-identity-policy-preview';
const FAIL = code => { throw new Error(code); };
function jwtClaims(jwt) {
  if (typeof jwt !== 'string' || jwt.length > 32768 || jwt.split('.').length !== 3) FAIL('INVALID_TOKEN_FORMAT');
  try { return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')); }
  catch { FAIL('INVALID_TOKEN_FORMAT'); }
}
function fresh(c, now) {
  return Number.isInteger(c.iat) && Number.isInteger(c.exp) &&
    c.iat <= now + 30 && c.iat >= now - 600 && c.exp > now;
}
async function json(fetcher, url, init, code) {
  let r;
  try { r = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20000) }); }
  catch { FAIL(code); }
  if (!r.ok) FAIL(code);
  try { return await r.json(); } catch { FAIL(code); }
}

export async function probe(env, fetcher=fetch, now=Math.floor(Date.now()/1000)) {
  const project=env.KTV_OIDC_LAB_PROJECT;
  // Fail closed before touching any service. Only this dedicated naming namespace is permitted.
  if (typeof project !== 'string' || !/^ktv-oidc-lab-[a-z0-9-]{3,16}$/.test(project) || project.endsWith('-')) FAIL('SANDBOX_PROJECT_REQUIRED');
  if (env.KTV_OIDC_LAB_CONFIRM !== project) FAIL('SANDBOX_CONFIRMATION_REQUIRED');
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF !== PREVIEW_REF ||
      !/^\d+$/.test(env.GITHUB_REPOSITORY_ID || '')) FAIL('MANUAL_PREVIEW_WORKFLOW_REQUIRED');
  const root='https://'+project+'.firebaseapp.com';
  const audience=root+'/ktv-oidc-lab';
  let tokenEndpoint;
  try { tokenEndpoint=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL); } catch { FAIL('INVALID_GITHUB_TOKEN_ENDPOINT'); }
  if (tokenEndpoint.protocol!=='https:' || tokenEndpoint.username || tokenEndpoint.password ||
      tokenEndpoint.port || !/(^|\.)actions\.githubusercontent\.com$/.test(tokenEndpoint.hostname)) FAIL('INVALID_GITHUB_TOKEN_ENDPOINT');
  if (!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) FAIL('GITHUB_ID_TOKEN_PERMISSION_REQUIRED');

  const config=await json(fetcher,root+'/__/firebase/init.json',{},'SANDBOX_CONFIG_UNAVAILABLE');
  if (config.projectId!==project || config.authDomain!==project+'.firebaseapp.com' ||
      typeof config.apiKey!=='string' || !/^[A-Za-z0-9_-]{20,128}$/.test(config.apiKey)) FAIL('SANDBOX_CONFIG_MISMATCH');
  tokenEndpoint.searchParams.set('audience',audience);
  const github=await json(fetcher,tokenEndpoint.href,
    {headers:{Authorization:'Bearer '+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}},'GITHUB_OIDC_REQUEST_FAILED');
  const claims=jwtClaims(github.value);
  // The payload decode is a local consistency check, not signature verification.
  // Firebase must authenticate the signature; the upstream trust policy must bind this exact workflow.
  if (claims.iss!==ISSUER || claims.aud!==audience || claims.ref!==PREVIEW_REF ||
      String(claims.repository_id)!==env.GITHUB_REPOSITORY_ID || claims.repository!==env.GITHUB_REPOSITORY ||
      !env.GITHUB_WORKFLOW_REF || claims.workflow_ref!==env.GITHUB_WORKFLOW_REF || claims.event_name!=='workflow_dispatch' ||
      typeof claims.sub!=='string' || !claims.sub || !fresh(claims,now)) FAIL('GITHUB_OIDC_CLAIMS_MISMATCH');
  const body={requestUri:'http://localhost',postBody:new URLSearchParams({id_token:github.value,providerId:PROVIDER}).toString(),
    returnSecureToken:true,returnIdpCredential:false,autoCreate:true};
  // Only the dedicated sandbox web API configuration, never an admin credential.
  const auth=await json(fetcher,'https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key='+encodeURIComponent(config.apiKey),
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},'FIREBASE_OIDC_EXCHANGE_FAILED');
  const id=jwtClaims(auth.idToken);
  if (id.iss!=='https://securetoken.google.com/'+project || id.aud!==project ||
      typeof auth.localId!=='string' || !auth.localId || id.sub!==auth.localId ||
      id.firebase?.sign_in_provider!==PROVIDER || !Array.isArray(id.firebase?.identities?.[PROVIDER]) ||
      id.firebase.identities[PROVIDER].length!==1 || id.firebase.identities[PROVIDER][0]!==claims.sub ||
      !fresh(id,now) || !Number.isInteger(id.auth_time) || id.auth_time>now+30 || id.auth_time<now-600) FAIL('FIREBASE_OIDC_CLAIMS_MISMATCH');
  // Never renew, persist, print or expose any returned token/UID; discard the refresh token.
  const endpoint='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/songs?pageSize=1';
  let denied;
  try { denied=await fetcher(endpoint,{headers:{Authorization:'Bearer '+auth.idToken},redirect:'error',signal:AbortSignal.timeout(20000)}); }
  catch { FAIL('SANDBOX_DENIAL_CHECK_UNAVAILABLE'); }
  if (denied.status!==403) FAIL('SANDBOX_EXPECTED_DENIAL_NOT_PROVEN');
  // A 403 is meaningful only if Firestore reports permission denial.
  let error;
  try { error=await denied.json(); } catch { FAIL('SANDBOX_EXPECTED_DENIAL_NOT_PROVEN'); }
  if (error?.error?.status!=='PERMISSION_DENIED') FAIL('SANDBOX_EXPECTED_DENIAL_NOT_PROVEN');
  return {sandboxConfig:'pass',githubClaims:'pass',firebaseExchange:'pass',firebaseClaims:'pass',defaultSongReadDenied:'pass',productionWrites:0};
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  probe(process.env).then(result=>console.log(JSON.stringify(result))).catch(error=>{
    // Fixed diagnostic code only, never raw URL/body/stack or provider messages.
    console.log('PROBE_FAILED:'+(/^[A-Z_]+$/.test(error?.message||'') ? error.message : 'UNEXPECTED'));
    process.exitCode=1;
  });
}
