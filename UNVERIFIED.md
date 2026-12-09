# Phase 2.3 UNVERIFIED CANDIDATE

Phase 2 remains **OPEN** pending live acceptance. Phase 3 is **on hold**.
This candidate reconstructs Phase 2.3 from the supplied Phase 2.2 archive.

The application runs tenant transactions using a hash of the authenticated
session. PostgreSQL resolves the hash to an active user before applying row
policies. The separate authentication role can call the identity and session
functions. The application role can call only the tenant resolver and has no
direct grants on identity tables or the broker credential envelope.

The auth database role is trusted to mint sessions after OIDC verification.
Short-lived access tokens can be exchanged while they remain fresh, subject to
the IP and account limits. Provider-side throttling, MFA and token issuance
policy require separate acceptance. Live database, Redis, OIDC and browser
acceptance remain pending. See [Windows acceptance guide](PHASE2-VERIFICATION.md).
