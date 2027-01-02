// Emulator only. This file is not deployed, and firestore.rules remains unchanged.
import { readFileSync } from 'node:fs';

const ACL = '/databases/$(database)/documents/automationAccess/songImport';
const helper = `
    // Preview: an independent, freshly authenticated principal. The allowlist
    // is console-managed; no client can read or write it. Missing = deny.
    function isSongImporter() {
      return request.auth != null
        && request.auth.token.firebase.sign_in_provider == 'oidc.ktv-automation'
        && request.auth.token.auth_time is int
        && request.auth.token.auth_time * 1000 <= request.time.toMillis()
        && request.time.toMillis() <= (request.auth.token.auth_time + 600) * 1000
        && exists(${ACL})
        && get(${ACL}).data.enabled == true
        && get(${ACL}).data.uid == request.auth.uid
        && request.auth.token.firebase.identities['oidc.ktv-automation'] ==
           [get(${ACL}).data.subject];
    }
    function validImportedSong(songId) {
      let s = request.resource.data;
      let v = s.verification;
      return validSong() && !('removed' in s)
        && s.videoId.matches('^[A-Za-z0-9_-]{11}$')
        && songId == 'yt_' + s.videoId
        && (s.vocalId == '' || s.vocalId == s.videoId)
        && s.createdAt == request.time && s.createdBy == request.auth.uid
        && v.lyrics == '已核對' && v.content == '已核對'
        && v.embedding == '已通過'
        && v.referenceDuration is int && v.referenceDuration > 0
        && v.videoDuration is int && v.videoDuration > 0
        && v.durationSource.size() > 0
        && v.checkedAt == request.time;
    }
`;

export function previewRules(base = readFileSync('firestore.rules', 'utf8')) {
  const anchor = '    match /songs/{songId} {';
  if (base.split(anchor).length !== 2) throw Error('Song rules anchor changed; review preview before running.');
  // Intentionally do not extend canReadSongs(): rooms and favorites use it.
  // Do not modify any existing allow clauses or ship the preview to Firebase.
  return base.replace(anchor, () => helper + anchor + `
      allow get, list: if isSongImporter();
      allow create: if isSongImporter() && validImportedSong(songId);
`);
}
