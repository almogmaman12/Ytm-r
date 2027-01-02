# Hosted PostgreSQL single-survivor baseline

The new private `cloud-pg-hosted-survivor-capture.mjs` is a real driver
adapter for a selected, separately authorized isolated Neon or Supabase
application database. It uses TLS-verified existing pg dependencies and
the existing native 18-table guard/inventory adapter, not an embedded
database or simulated transport. It has no DDL, data writes, raw/general
application SQL interface, signer, or production import.

It is intentionally a baseline capture, not the complete signed
single-survivor report. The existing production `server/server.js` router
still blocks independent_required startup; the private host factory
cannot yet bind a qualified live owner. The existing native PG schema
migration creates native owner guard, binding and receipt tables but
does not establish a database-level policy/trigger proving direct
unfenced DML is rejected for the unrestricted runtime role; the application
transaction checks alone do not discharge that fault. The previous PG pool
helper also hardcodes live schemas/principals and is unsuitable for a
disposable isolated resource. This adapter addresses the real isolated
capture transport, not the absent write grant or privilege proof.

## Required actual isolated resources and evidence

- Exact separately authorized four-scenario plan and current main, source
  tree, workflow and server entrypoint pins; independently retained
  excluded production inventory. One **distinct** disposable physical PG
  database per scenario and one separate approved old-provider transfer
  fixture. A production project/schema is not a valid substitute. Current
  account metadata in the reviewed session lists only the existing
  production Supabase project; no isolated Supabase project was identified.
  No isolated Neon resource was established by this review.
- Explicit dedicated PostgreSQL runtime role and private schema named
  `ytmr_cert_<16 lowercase hex>`, not a production/admin role, with TLS-only
  endpoint, authenticated project/DB/principal/binding identity from provider
  metadata, and no other tenant/schema grants. The actual guard lock needs
  narrowly granted lock privileges on the disposable native control tables;
  the app tables for this capture have read-only permissions. No actual
  creation or grant is authorized by this source.
- All 18 disposable tables with exact native schema and canonical synthetic
  inventory, pre-existing qualified native owner binding/epoch/revision and
  independently signed checkpoint digest. No initial owner seed is supplied
  by this adapter. Fresh independent signature binds the exact plan/resource/
  endpoint/principal/schema, current owner pin, and all three denied providers.
  The signer must independently observe absence of their credentials and
  enforce/read back real egress denial; the adapter's one connection alone
  does not prove a runner-wide network policy.
- Actual provider free-plan quota observations and scoped reservation;
  started-at and bounded wall/monotonic deadline. The adapter refuses absent,
  stale, altered or wrongly signed scope and reserves before opening the
  chosen driver. It never creates another app provider transport. It then
  verifies the actual authenticated role/database/schema/primary status
  and app-table DML privilege denial before native guarded capture. The
  captured checkpoint must match the independently pinned digest. Only
  sanitized digests/count are returned, not rows or credentials.

## What remains for hosted certification

The already approved isolated DO journal qualification is a prerequisite, not
a substitute for durable owner issuance/transfer exclusion, independent
accepted-head/latest-pin/slot signer and durable encrypted retention/custody.
The existing full-host acceptance contract requires actual server HTTP/WS
ingress for nine services and all 68 named methods, all 41 mutation ACKs
after independently durable journal acceptance and exact native commit,
direct unfenced DML refusal with the actual writing role (not just the
read-only role used here), stale-owner and lifecycle fault evidence, exact
fresh-process disaster key recovery and independently signed cleanup/egress/
quota evidence. These are not proved by a successful baseline capture.

No new supplier, paid plan, actual resource creation, credential issuance,
production SQL or cloud test was performed. Before hosted execution the
operator must identify an authorized, free isolated resource and the exact
scope/credentials, prove safe authority and independent custody, review the
separate provider setup/cleanup approval, and run the exact guarded adapter.
The small local tests only exercise rejection before a driver connection.
