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

## Actual sandbox identity probe (prepared, not executed against the cloud)

`tests/automation-oidc-lab-probe.mjs` is a standalone manual-run-only probe for a newly created, isolated and verified Spark project. The `ktv-oidc-lab-` name guard is an additional safety check, not proof of project ownership. Before any run, confirm the project is new, unbilled, contains no family data, and has Firestore deny-all rules. No live credentials or identifiers are committed or stored in Actions secrets, variables, artifacts, or logs.

The probe checks the isolated web configuration and GitHub short-lived OIDC claims, attempts the documented Identity Platform manual token exchange, validates the resulting claims, and requires a Firestore permission-denied response before any ACL is enabled. It performs no Firestore write. It never emits tokens, keys, user IDs, provider error bodies, or personal account data. It discards refresh credentials and never renews them. Only the explicitly authorized sandbox may be used; the actual provider compatibility is unproven. GitHub's OIDC discovery document does not supply a conventional browser authorization endpoint, so this manual exchange may fail; failure is a stop, not a reason to relax authentication.

The sandbox must be provisioned independently first. The real probe must be run in an explicitly reviewed manual workflow with job-scoped `id-token: write` (no other cloud permissions), on the preview branch, using runtime project confirmation and the sandbox's public Hosting web configuration. No live workflow is enabled or merged by this change. OIDC exchange with an untrusted repository is not production-grade trust; the future production upstream trust condition and denial tests must be designed and separately verified.

The separate `automation-oidc-lab-probe.test.mjs` suite uses only synthetic in-memory tokens and mocked HTTP, with no network requests. CI runs that suite only. This proves guard behavior, not real identity exchange.