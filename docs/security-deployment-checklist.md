# Security deployment verification checklist

This checklist tracks controls that repository source cannot establish. A checked source-code change does not by itself prove a deployed control is effective. Record the owner, evidence source, review date, and any unresolved blocker for each applicable item. Prefer configuration inspection and existing telemetry; do not probe production or generate load as part of routine review.

## Request and resource limits

- [ ] Confirm effective ingress request-target, request-body, response-byte, rate, concurrency, and deadline limits for API and web routes.
- [ ] Confirm the deployed API version enforces GraphQL depth/cost limits and bounded evaluation/ruleset validation; record current configured values.
- [ ] Review existing query, request-duration, worker-memory, and database-pool telemetry for normal tenant workloads. Do not use a live load test to establish a security boundary.
- [ ] Verify database search indexes and query plans against supported tenant cardinalities. Confirm whether ruleset search can examine substantially more rows than it returns.
- [ ] Confirm the maximum serialized ruleset definition and response sizes in stored data using aggregate metadata only; do not export tenant content.

## Browser and proxy boundary

- [ ] Confirm ingress sets a canonical Host, strips client-provided `X-Forwarded-Host`, and prevents untrusted direct access to the Next.js origin.
- [ ] Confirm the final deployed response carries `Content-Security-Policy: frame-ancestors 'none'` (or the approved narrow embedding policy) and no hosting layer overrides it.
- [ ] Review `WEB_ACTION_ALLOWED_ORIGINS`; keep it empty unless a specific additional trusted host is approved and documented.
- [ ] Verify that supported state-changing browser requests include a valid Origin and that cross-origin requests are rejected. Use owner-controlled staging and dummy accounts only if a browser check is required.

## Identity, session, and Redis

- [ ] Confirm deployed OIDC issuer and discovered JWKS endpoints use HTTPS and match the intended issuer, audience, algorithms, tenant claim, and permission mapping.
- [ ] Confirm API and web origins use HTTPS except for explicit loopback-only development configuration.
- [ ] Verify Redis capacity, eviction policy, key partitioning, transaction TTL, and rate/concurrency controls for unauthenticated login initiation; confirm temporary login keys cannot starve authenticated sessions.
- [ ] Confirm logout failures are visible as service-unavailable outcomes and that operators understand server-side revocation was not confirmed during a Redis outage.
- [ ] Confirm Redis credentials and session encryption keys are environment-specific and never logged.

## Data, logs, and local services

- [ ] Confirm tenant-scoped database indexes, constraints, and tenant cardinality from schema/configuration and existing telemetry.
- [ ] Review effective log sink access, tenant partitioning, retention, and reader roles; verify routine error logs contain stable codes/correlation IDs rather than caller-controlled values or secrets.
- [ ] Confirm local Compose PostgreSQL is bound to loopback and development credentials are not reused in deployed environments.
- [ ] Validate CSV formula-neutralization behavior in each supported spreadsheet using benign test values and a disposable profile; do not use formulas that access files, contact networks, or change data.

## Evidence and unresolved leads

For every audit lead that depends on a deployment fact, record either the evidence that resolves the blocker or the exact remaining blocker. Do not reclassify a `needs_validation` lead as confirmed or resolved solely because preventive source hardening was implemented. Staging checks require owner approval, dummy principals/data, strict bounds, and an isolated environment.
