# Selectel: experimental status

Status recorded 19 October 2026. This integration is not accepted for production.
The repository consolidation is separate from any production deployment.

For the refreshed code trace, read-only test evidence and remaining acceptance
boundaries see [25 October diagnosis](selectel-diagnosis-20261025.md).

## Known limitations

The account lifecycle now supports repeated reviewed deletion and reconnection.
**Connect and collect** saves new access and starts one first collection/import;
repeating that request returns its state instead of launching again. Credential
editing remains save-only. A reactivated account requires fresh access, uses a new
connection generation, and starts with scheduling off. Old connection forms and
old lifecycle reviews cannot authorize a later cycle. Deleted accounts disappear
from the list; the ordinary connection form performs fenced activation with fresh
credentials before connecting again. Internal deletion markers remain for replay
protection and are not reconnect cards.

An uncertain import still blocks collection. Account deletion can review the
current state and atomically retire the exact old run when its receipt is missing
or incomplete. One account-level confirmation authorizes cleanup and retirement;
it never records the old import as successful or retries it. Active writes,
conflicting receipts, missing ownership evidence and foreign dependencies still
block deletion. A lost deletion response resumes the same durable operation.

Deletion removes proven account-created cards without foreign dependencies and
the account's inventory/registry. Adopted cards, their IPs, and shared/unowned
placement survive; Selectel claims and metadata are detached. Existing native
field values are not restored to a historical pre-Selectel snapshot. Audit receipts
and the deletion fence remain. Reconnection matches strong identities afresh;
previous weak/manual decisions are not silently retained as ownership evidence.
Ambiguous-candidate confirmation remains a separate gate.
See the repeated-cycle acceptance procedure in the test operations guide.

As of 4 November, a fresh dedicated resource with a canonical provider UUID and
known placement can be created automatically when no candidates or identity
conflicts exist. A unique compatible public-address/confirmed guest-WAN candidate
can be adopted automatically; ambiguous, name-only, occupied and conflicting
candidates still require review. Manual binding and first creation remain available.
The operator explicitly authorized this policy change. A missing AZ no longer
prevents creating a cloud VM if its region is known; the regional Site explicitly
says the zone is unknown. Known existing placement is not downgraded.

For fresh VM ports with missing network or subnet scope, the Guard account
receipt keeps `components[].vm_id` and `unresolved_addresses` (port, network
and subnet IDs, fixed IP and reason). These observations never supply a mask,
gateway, VRF or Primary. Retained ports are excluded. The same run ID replays
its original evidence. A new import reevaluates scope from the current snapshot.

### Direct public port evidence (16 December 2026)

For a fresh Nova VM port with one IPv4 allocation and a missing network or
subnet in completed Neutron lists, Sync can also read the project-scoped
[Public Network API](https://docs.selectel.ru/api/cloud-public-network/).
It uses the [regional catalog endpoint](https://docs.selectel.ru/api/urls/)
and GET /v1/public_ports/{port_id}. The collector checks port, project, network,
IP, CIDR and gateway. Conflicting ports, ambiguous collections, multiple fixed
IPs and private RFC1918 addresses are excluded. This is a scoped lookup,
not an enumeration of all public resources.

The audit document keeps public_port_evidence separately. After a confirmed
import the private Sync account state holds the observations for that run ID.
A new launch clears them. The 32-observation limit per account includes
unavailable endpoints, refusals and mismatches. Remaining candidates count
toward omitted. Failure rows carry a diagnostic without subnet or gateway.
The child can omit optional evidence at the wire size limit. Near the private
state size limit only STATE_BUDGET_EXCEEDED is kept. The public summary, Guard
import and Neutron datasets do not receive these parameters. A service CIDR
does not establish prefix ownership, VRF, Primary or assignment. Guard can
still report network_scope_missing or subnet_scope_missing.

Offline coverage in tests/test_selectel_public_ports.py reproduces the
cloud-gate pattern with synthetic data. Shared test and production acceptance
remain outstanding.

### Existing native projection

Cloud port/subnet/network identity supports native interfaces, isolated VRFs,
prefixes, IPs, floating-IP NAT and primary selection, plus attached VirtualDisk
records. Existing primary addresses and foreign assignments survive. Component
provenance controls repeated collection and account cleanup. Provider allocations
without confirmed physical interface ownership are represented, under the
operator-authorized policy in PR #138, on a logical allocation interface when
no existing IP record conflicts. Existing foreign assignments are preserved.
All observed addresses remain searchable on the Device. This does not prove
physical NIC ownership or guest routing. Existing Sites/Regions are preserved;
new Regions are no longer created automatically.
See the [completion and acceptance checklist](selectel-completion-checklist.md).
Implementation and CI do not establish real-account or production acceptance.

On 27 October the operator deployed PR #129 to test and opening the first-creation
review failed with `SimpleLazyObject has no attribute objects`. Browser authentication
wraps the user; Guard incorrectly derived the model manager from that wrapper's type.
Permission reloads now use Django's configured user model, keeping fresh permission
and object-constraint checks. The native form scenario exercises lazy request users
for GET, POST, refusal and receipt replay. This fixes the review/creation path, not
matching policy, and does not authorize new records or enable schedules by itself.

The coordinated test update and read-only receipt lookup are documented in
[automated recovery](operations/selectel-recovery.md). This adds evidence-based
confirmation for new runs; historical runs without an intent digest are not
automatically cleared, and missing receipts never authorize retry. No deployment
or live acceptance is implied by this implementation.

- The test installation reported an unconfirmed import for two accounts. Some
  writes may have committed. The screenshot does not identify the underlying
  exception or prove a matching failure; reconcile the original run in NetBox
  before considering a new import.
- Native resource matching and dedicated server port-to-NIC identity remain under
  investigation. See [port evidence](selectel-port-evidence.md) and
  [outstanding work](selectel-backlog.md).
- The GitHub integration run for 11a48eb failed in the native Selectel scenario:
  `provider_placement.ensure` raised `DependencyGuardBlocked: PERMISSION_DENIED`
  while creating a Region. PR #113 subsequently fixed creation permission checks
  against saved rows with transactional rollback. The historical failure is not
  current CI evidence, and the code fix is not acceptance of the test installation.

## Existing execution boundaries

### Native creation permission correction (25 October 2026)

Read-only operator diagnostics reproduced a model/object permission mismatch:
the dedicated non-superuser importer has `dcim.add_region` and `dcim.add_site`,
but NetBox denies these permissions against unsaved Region/Site instances.
The Selectel writer previously checked only the unsaved object, blocking creation.
Selectel now checks the model grant, validates and provisionally saves the object,
then checks the full object permission inside an atomic savepoint. Constraint
denial rolls back the row; the enclosing account transaction still owns inventory,
bindings, provenance and the final receipt. The shared Guard helper and other
providers are unchanged. A model grant alone never authorizes committed creation.

This is a reproduced current blocker, not a proven explanation of every historical
`IMPORT_UNCONFIRMED`. No account state is cleared by the correction. Native import
acceptance still requires disposable NetBox constraint/rollback tests and a separately
authorized test deployment/run.

### Rules for future implementation

Keep collection, normalization, identity evidence, planning/policy and Guard writes
in their existing layers. Extend the maintained integration rather than installing
the old reconnaissance prototype beside it. Do not match resources by display name
alone or promote weak port/NIC evidence to authoritative ownership. Test ambiguous
identity, pagination, duplicate observations, partial writes and lost responses.
Changes to shared policy must retain ESXi, Proxmox VM/LXC and pfSense contracts.
Use the [development workflow](development.md); do not enable native reconciliation
or account schedules in migrations, fixtures or deployment scripts. Acceptance
requires an explicitly authorized test run and reconciliation of its result.

### Runtime safeguards

- A completed account import requires a structured Guard result for the requested
  account, with nonnegative integer counts, boolean write/replay flags, placement
  results and a recognized native mode (including native counts in automatic mode).
  Empty, malformed or wrong-account responses remain `IMPORT_UNCONFIRMED`; no
  automatic retry or state reset follows. This validates the existing response
  contract; receipt reconciliation is a separate read-only operation and does not
  certify provider coverage/native matching.
- A typed, definitive Guard transport refusal is reported as
  `NETBOX_IMPORT_REFUSED`; possible writes still produce `IMPORT_UNCONFIRMED`.
  Existing uncertain account states are not reclassified or cleared retroactively.
  The UI distinguishes saved/unverified access from acknowledged import, shows the
  run UUID and disables collection for unresolved outcomes. It explicitly explains
  that collection currently includes import and does not offer a separate plan.

- Collection needs explicit account credentials and a configured importer token.
- A missing schedule defaults to off. Account disable blocks new collection;
  it does not cancel an already running write.
- `IMPORT_UNCONFIRMED` and `RUN_INTERRUPTED` block manual collection and scheduled
  retries. Do not clear these states merely to obtain a green UI.
- Native reconciliation requires the explicit Guard configuration
  `selectel_native_reconcile = True`; it must not be enabled as part of repository
  consolidation.
- No production services, schedules, configuration or data are changed by this
  documentation update. No completion or production acceptance is claimed.

## Local work reviewed during consolidation

The three local Selectel evidence/backlog updates are retained. The future product
architecture and its Map decision link are retained as future plans, not runtime
requirements. The separate early `netbox_sync/selectel/` reconnaissance prototype,
its probe files and tests are preserved in the original local working directory;
they are not installed alongside the newer collector in `tools/selectel_audit`.
The local production inventory remains local because it contains deployment details;
its 11 October records are historical evidence, not a fresh version check.

## Collection response boundaries

Collection retains already-read pages with an explicit diagnostic when next-page
metadata is malformed/conflicting or an explicit page limit is invalid. These
responses never become an empty successful collection. Existing same-collection
URL restrictions, page/request budgets and retained-missing policies remain.

Retriable API responses honor numeric or HTTP-date `Retry-After` up to 30 seconds
within the overall request budget. Longer or malformed values stop the attempt
with the HTTP diagnostic instead of retrying early or waiting without a bound.
Absent headers retain the existing bounded backoff; Guard writes are not retried.

### Atomic import refusal diagnostics (26 October 2026)

New Guard responses distinguish confirmed rollback from post-commit response failure.
The view catches import exceptions inside an outer atomic boundary and marks rollback;
commit failures and response construction remain outside that catch. Only a 409 with
PROVIDER_IMPORT_ROLLED_BACK, boolean rolled_back=true and the exact requested account
and nonce is recognized by Sync as NETBOX_IMPORT_REFUSED. Legacy generic 409 responses,
wrong-run responses, lost responses and 5xx retain uncertainty. Historical errors are
not reclassified from access logs or missing receipts.

Only closed reason categories, HTTP status and event UUID are retained through the
child, account state and public UI. No remote exception messages, SQL or invalid field
values are exposed. Coordinated test Sync/Guard deployment is required. This improves
future evidence; it does not establish the cause of the old 08cd3347 run or authorize
another import/baseline acceptance.

### Structural validation evidence (26 October 2026)

Test run `72ce8742-5935-4ce9-99b1-29aa7dee2347` received a confirmed atomic
OBJECT_VALIDATION refusal (event `fe88dd03-cd60-413a-ae8f-533ce23fdd9c`).
Its failing field is not yet known. Future refusals include allowlisted model,
positive object ID when available, validation phase, and up to 12 field/code pairs.
Exception messages, parameters and field values are never included. Unknown labels
are generalized; Sync revalidates the projection at process and public boundaries.
An ID identifies the object being validated, not proof that it was saved.

Validation, transaction boundaries, existing bindings and retry policy are unchanged.
Deploy both test Guard and Sync, then inspect a new manual collection's diagnostic.
Do not accept a historical baseline for this confirmed refusal. Production is out
of scope. Native rollback and browser-rendering regressions cover this contract.

### Legacy placement compatibility (26 October 2026)

Test run `1e23bb4a-eb98-457a-bf6b-81d8ea7df503` failed validation of an unsaved
Region (`__all__`, no detailed code). The operator confirmed existing account
29916 regions kz-1, ru-1, ru-3, ru-7, ru-8 and ru-9 (IDs 1, 5, 2, 3, 6, 4).
Source history exposes a reproducible upgrade defect: V1 created deterministic
placement slugs without creation provenance; V2 recognized only proven legacy
objects and otherwise attempted a duplicate with the same name. The exact live
conflicting slug has not been read; these observations support that diagnosis.

Resolve now reuses an unowned V1 Region/Site only at its exact account-scoped
legacy slug, with all expected values equal, a root Region and object view
permission. Any existing ownership proof outside the legacy migration path or
value mismatch refuses the operation. Reuse does not save the placement object
or add a creation proof: it does not authorize renaming or automatic deletion.
New objects and previously proven objects retain their existing policy. Tests
cover repeated reuse, mismatches, foreign ownership, permissions and native
imports retaining IDs/fields while excluding legacy placement from deletion.


## Account cleanup under validation

Account deletion uses one account-level confirmation and a compact count summary.
Preparing deletion disables new collections; it does not stop a running writer.
The lifecycle lock and exact-run retirement checks still apply. No per-object
confirmation is required. Blockers are grouped, with object details collapsed.

Created native resources are removed using `ProviderCreatedObject` or original
successful create receipts tied to the same native row creation timestamp.
Network projection receipts distinguish creation from adoption. Account-owned
IP addresses, prefixes, VLANs and VLAN groups can be removed in the same transaction
as cards, provider registry, network links and provider claims. An adopted prefix's
VLAN introduced by that projection is restored when the current value still matches
the claim. Independently created objects and their IP assignments are preserved;
removal releases Selectel claims, not their independently owned data. Previously
overwritten native fields are not reconstructed without recorded prior values.

Missing legacy provenance, later conflicting edits and foreign dependencies remain
explicit blockers, not permission to guess ownership from names or IP addresses.
Lifecycle audit receipts and replay fences remain after account removal. IPAM
receipts stay immutable; only network mappings/links whose account is fenced deleted
can be released. Reconnection does not replay an old IPAM operation.

The test Guard updater extends network removal permissions only for the dedicated
service user already explicitly enabled for lifecycle removal; it never rotates its
token or grants permissions to an unrelated account. No production deployment is
part of this change. Native PostgreSQL and repeated-cycle acceptance are required.
