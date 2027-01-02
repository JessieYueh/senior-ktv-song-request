# Independent song-import authorization: isolated preview

This is an emulator-only proof of least privilege. **Nothing here enables real authentication, deploys rules, grants IAM access, provisions a service identity or writes a production song.** Production `firestore.rules` is unchanged.

## Proposed boundary

- Short-lived, non-human federated identity; no personal login, password, API secret, service-account key, refresh token or OAuth token committed, set as a GitHub secret/variable, printed, or saved.
- Candidate identity through a dedicated OIDC provider. Verify real provider support and the actual verified Firebase token claims in an isolated test before any live configuration. The preview claims are synthetic. The final upstream design may use tightly scoped WIF and a credential with only OIDC identity-token minting; no Firestore IAM roles, no arbitrary signing rights.
- A single private ACL document, provisioned only by an authorized console operator, pins UID and upstream subject, defaults to denied, and can immediately turn off importer access without touching user accounts. The session must be freshly authenticated (ten-minute authorization window).
- Importer may list/read only the song collection and create valid, fully verified new songs at canonical `yt_<videoId>` paths. It cannot overwrite, delete, restore, change account/device permissions, read other users' documents, or read/write rooms, queues, commands, favorites or the ACL. Existing family privileges and rules remain intact.
- The app must also perform artist/title/recording-version deduplication, honor deleted songs, verify original full song, visible lyrics and embedded playback, limit each import to 3–5 verified records, and perform server readback. Rules cannot prove that human/media verification is factually correct or enforce these semantic checks; the preview does not implement a rate limit, and that requires further design before activation.

## Activation gates (all required)

1. Verify the target project's existing published rules, Auth and IAM; verify exact GitHub repository/workflow/ref on the upstream trust channel; test unauthorized sources and expired sessions.
2. Test actual Firebase OIDC exchange and token fields without recording secrets, verify compatibility with the free plan and no impact to existing sign-in. Do not upgrade Auth or billing or deploy changes in the production project as part of this preview.
3. Review and approve the separate least-privilege rule addition, regression and adversarial results, and any operational/quota safeguards.
4. Verify production rules after authorized deployment, keep the importer disabled until identity and denial tests pass. A first real-song write must be deduplicated and fully verified, then read back. No synthetic production songs and no existing account changes.
5. Do not change the existing weekly task to use the identity until formal activation and acceptance complete.

Run the preview with the existing test dependencies and Firestore emulator. The candidate rule additions exist only in test code. The test uses synthetic records/claims and demo projects; it must not contact a production database.
