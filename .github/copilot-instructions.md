# Security expectations for code changes

Apply these expectations to every change, using the requirements that are relevant to the files and behavior being changed.

- Consult the **SECURITY CHECKLIST** in the repository-root `to-do-list.txt` for affected areas. Treat it as ongoing work; do not mark items complete or claim a security review without verification and recorded evidence.
- Before changing security-sensitive behavior, identify the data involved, who may access it, and the trust boundaries crossed by the change.
- Enforce authentication and authorization on the server for every sensitive operation. Scope data access to the authorized account or role; never rely on renderer-side controls alone.
- Validate and bound untrusted input at trusted boundaries. Use appropriate rate limits, avoid exposing secrets or personal data in errors and logs, and test rejected as well as accepted requests.
- Keep credentials out of source, logs, and application builds. Use environment-managed secrets, least-privilege service credentials, and established rotation practices.
- Protect sensitive data in transit and at rest, including exports, backups, and local sessions. Keep encryption keys separate from the data they protect.
- Preserve Electron security boundaries: context isolation, sandboxing, disabled Node integration, validated IPC inputs, safe navigation, and restricted external URLs. Do not add renderer access to privileged APIs without a narrow, validated preload interface.
- Add or update focused tests for security-relevant behavior, especially authorization denials, account isolation, input boundaries, and session revocation. Run the smallest relevant test suite and security scans when applicable.
- Surface unresolved security risks and failed checks explicitly. Passing tests or scans alone do not prove the application is secure.
