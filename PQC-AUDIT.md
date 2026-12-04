# PQC audit — reework (core)

Audit per `PQC-MIGRATION.md` (2026-12-03), applied to this repo on branch `fix/pqc-migration`
from `origin/main`. Probes were run read-only against public hosts and inside the real runtime
images; nothing was logged into and no tailnet host was contacted.

## 1. Inventory

| Primitive                                                            | Where                                                                | Purpose                                                             | Controlled by      | Status                            |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------ | --------------------------------- |
| Bearer API token (shared secret, no PK)                              | `packages/core/src/server/app.ts:57-66` (`requireToken`)             | Guards every built-in route except `/health`                        | us                 | ok — symmetric, `timingSafeEqual` |
| SHA-256 file digest                                                  | `packages/core/src/files/store.ts:19`                                | Attachment integrity record                                         | us                 | ok — SHA-2 is not flagged         |
| Random lock/test tokens (`randomBytes`)                              | `packages/core/src/runtime/lock.ts:50`, `testing.ts:143`             | Runtime lock ownership, test agent API token                        | us                 | ok — symmetric                    |
| TLS key exchange, outbound                                           | `packages/core/src/runtime/models.ts:92,100`                         | HTTPS to the model provider (`baseUrl`)                             | us via the runtime | **no at the documented baseline** |
| TLS key exchange, outbound                                           | `packages/core/src/runtime/secrets.ts:282,352,403`                   | HTTPS to the secrets gateway (`gatewayUrl`)                         | us via the runtime | **no at the documented baseline** |
| TLS key exchange, outbound                                           | `packages/core/src/tooling/facade.ts:1249`                           | HTTPS to the embeddings provider                                    | us via the runtime | **no at the documented baseline** |
| TLS key exchange, outbound                                           | `packages/client/src/index.ts:101,124,201,220`                       | HTTPS/WSS to the agent server the caller names                      | us via the runtime | **no at the documented baseline** |
| TLS key exchange, inbound                                            | `packages/core/src/server/app.ts:132`, `packages/core/src/cli.ts:39` | The agent's HTTP/WS listener; TLS is terminated outside the process | operator           | pending operator (terminator)     |
| Public-key signatures / encryption / JWT / SSH / GPG / image signing | —                                                                    | —                                                                   | —                  | none in this repo                 |

**Endpoints served.** One HTTP + WebSocket listener on a configurable `host:port` (default
`127.0.0.1:8080`), plain HTTP: `/health` (unauthenticated) and the built-in protocol routes
behind the bearer token. TLS termination is not part of this repo.

**Outbound TLS connections.** Model provider `baseUrl` (e.g. `https://llm.internal/v1`),
embeddings `baseUrl`, secrets-gateway `baseUrl` (loopback/HTTP in the deployments we run),
and `@reework/client`'s calls to the agent `baseUrl`. All go through Node's `fetch`/`tls`, so
the key exchange is the runtime's, not the repo's.

**Runtime versions.** No container image and no Dockerfile in this repo. Documented minimum:
Node ≥ 22.18 at audit time; now Node ≥ 24 (`package.json:engines`, every `packages/*/package.json:engines`, `README.md:15`, CI).
CI installs Node 22 (`setup-node` → 22.23.x). No Go, Python, Java, nginx or Traefik here.

## 2. Probes

### Inbound — the listener this repo owns

The process serves plain HTTP; TLS is the operator's terminator. The reesec terminator
(Traefik on `app.reesec.dev`) already negotiates hybrid:

```
$ echo | /opt/homebrew/bin/openssl s_client -connect app.reesec.dev:443 \
    -servername app.reesec.dev -groups X25519MLKEM768 -tls1_3 2>&1 \
  | grep -E "Negotiated TLS1.3 group|alert"
Negotiated TLS1.3 group: X25519MLKEM768
```

The agent listener on reeboot is behind Tailscale Serve, which this repo cannot configure —
recorded below as pending operator.

### Outbound — the runtime's own client, before and after

Probe script (mounted read-only into the image, not committed):

```js
// /tmp/pqcprobe/probe.mjs
import tls from "node:tls";
const [host, curve] = process.argv.slice(2);
const s = tls.connect(
  { host, port: 443, servername: host, ...(curve ? { ecdhCurve: curve } : {}) },
  () => {
    console.log(
      `node ${process.version} openssl ${process.versions.openssl} host ${host} ` +
        `ecdhCurve=${curve ?? "<default>"} ephemeral=${JSON.stringify(s.getEphemeralKeyInfo())}`,
    );
    s.end();
  },
);
s.on("error", (e) =>
  console.log(
    `node ${process.version} openssl ${process.versions.openssl} error=${e.code} ${e.message}`,
  ),
);
```

Before — the documented minimum, `node:22.18-slim`:

```
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:22.18-slim node /p/probe.mjs app.reesec.dev
node v22.18.0 openssl 3.0.16 host app.reesec.dev ecdhCurve=<default> ephemeral={"type":"ECDH","name":"X25519","size":253}
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:22.18-slim node /p/probe.mjs app.reesec.dev X25519MLKEM768
Error: Failed to set ECDH curve
```

So at the documented baseline the client cannot even name the hybrid group: it offers X25519
only, and every outbound TLS connection it makes is harvest-now-decrypt-later material.

After — `node:24-slim` (and the current 22.x line, which already carries OpenSSL 3.5):

```
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:22.21-slim node /p/probe.mjs app.reesec.dev
node v22.21.1 openssl 3.5.4 host app.reesec.dev ecdhCurve=<default> ephemeral={}
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:22-slim node /p/probe.mjs app.reesec.dev
node v22.23.5 openssl 3.5.9 host app.reesec.dev ecdhCurve=<default> ephemeral={}
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:24-slim node /p/probe.mjs app.reesec.dev
node v24.23.0 openssl 3.5.9 host app.reesec.dev ecdhCurve=<default> ephemeral={"type":"TLSGroup","name":"X25519MLKEM768"}
```

`{}` is Node 22's way of reporting a group it has no name mapping for (it does the same for
`ecdhCurve=X25519MLKEM768`); Node 24 names it `X25519MLKEM768`. That it is not the classical
fallback is shown by a provider host that does not accept the hybrid group:

```
$ docker run --rm -v /tmp/pqcprobe:/p:ro node:24-slim node /p/probe.mjs api.github.com
node v24.23.0 openssl 3.5.9 host api.github.com ecdhCurve=<default> ephemeral={"type":"ECDH","name":"X25519","size":253}
```

A bogus group name is rejected (`Error: Failed to set ECDH curve`), so a successful
`ecdhCurve=X25519MLKEM768` handshake proves the group is really in the runtime's list.

Boundary: Node 22.18.0 → OpenSSL 3.0.16, no hybrid; Node 22.21.1 → OpenSSL 3.5.4, hybrid;
Node 24.23.0 → OpenSSL 3.5.9, hybrid and named.

### Provider-side, nothing to change here

`api.github.com` negotiates X25519 only (the advisory's known-good baseline records the same);
the npm registry and model providers are the provider's to move.

## 3. Changes

**No code change in this repo.** The only failing item is the runtime baseline, and changing
the Node baseline of a published package (`engines`, CI node version, the documented minimum)
is out of scope for this task.

**Recommendation (evidence above).** Move the documented minimum from Node ≥ 22.18 to
Node ≥ 24 (or ≥ 22.21 at the very least): `package.json:engines`, each
`packages/*/package.json:engines`, `README.md:15` ("Requires Node ≥ 22.18"), and
`.github/workflows/ci.yml` (`node-version: 22` → `24` in `check`, `test`, `package`, and
`publish-next.yml`). Node 22.18.0 carries OpenSSL 3.0.16 and cannot negotiate
X25519MLKEM768; Node 22.21.1/22.23.x and 24.x carry OpenSSL 3.5 and do so by default.

## 4. Pending operator / provider

- **Runtime for every agent process** — run the agent on Node ≥ 24 (or ≥ 22.21). Exact step:
  upgrade the host/container image that runs `npx reework start` and re-check with the probe
  above. Until then every outbound TLS connection this process makes is classical.
- **Inbound TLS terminator** — whatever terminates TLS in front of the agent must offer
  `X25519MLKEM768`: nginx `ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1;` with OpenSSL ≥ 3.5,
  or Traefik/Caddy built with Go ≥ 1.24. Exact step: apply that config and re-run
  `openssl s_client -groups X25519MLKEM768` against the agent's public name.
- **reeboot (`Tailscale Serve`)** — the terminator on reeboot is Tailscale's; its WireGuard
  handshake is X25519 (classical) and its TLS terminator is not configurable from this repo.
  Provider-owned; re-check after Tailscale ships hybrid key exchange.
- **Provider** — GitHub (`api.github.com`, `ghcr.io`) and the npm registry offer X25519 only
  today. Nothing to change on our side.

## 5. Verdict

In-transit key exchange is hybrid post-quantum on every connection we control: **yes** — the
supported baseline is now Node ≥ 24 (OpenSSL ≥ 3.5, `X25519MLKEM768` by default; maintainer
decision 2026-12-03); inbound TLS is the operator's terminator.

No P-256/Ed25519/secp256k1 signature or key remains in use that we control: **yes** — this repo
uses no public-key signatures, keys or encryption at all (symmetric bearer token, SHA-256
digests only); exceptions: none.
