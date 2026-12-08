// A local secrets gateway for tests: proxy, raw and model pass-through routes
// with the wire protocol core's gateway backend speaks.
import { createServer } from "node:http";
import type { IncomingHttpHeaders, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach } from "vitest";

export interface RecordedGatewayRequest {
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}

export interface GatewaySecret {
  readonly value: string;
  readonly header?: string;
  readonly query?: string;
  readonly hosts?: readonly string[];
}

export interface GatewayUpstream {
  readonly baseUrl: string;
  readonly apiKey: string;
}

export interface FakeGatewayConfig {
  readonly secrets: Record<string, GatewaySecret>;
  readonly raw: readonly string[];
  readonly upstreams: Record<string, GatewayUpstream>;
}

export interface FakeGateway {
  readonly url: string;
  readonly requests: RecordedGatewayRequest[];
  close(): Promise<void>;
}

const open: FakeGateway[] = [];

afterEach(async () => {
  while (open.length > 0) await open.pop()!.close();
});

const PROXY = "/plugins/secrets-gateway/open/proxy";
const RAW = "/plugins/secrets-gateway/open/raw";
const LLM = "/plugins/secrets-gateway/open/llm/";

function reply(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function startFakeGateway(config: FakeGatewayConfig): Promise<FakeGateway> {
  const requests: RecordedGatewayRequest[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      requests.push({ path: req.url ?? "", headers: req.headers, body });
      const path = req.url ?? "";
      if (path === PROXY) {
        const secret = config.secrets[String(body.secret)];
        const target = String(body.url);
        if (!secret) return reply(res, 403, { error: "secret not allowed" });
        const url = new URL(target);
        if (secret.hosts && !secret.hosts.includes(url.hostname)) {
          return reply(res, 403, { error: "host not allowed" });
        }
        const headers = new Headers((body.headers ?? {}) as Record<string, string>);
        if (secret.header) headers.set(secret.header, secret.value);
        if (secret.query) url.searchParams.set(secret.query, secret.value);
        const forwardedBody =
          typeof body.body === "string"
            ? body.body
            : typeof body.bodyBase64 === "string"
              ? Buffer.from(body.bodyBase64, "base64")
              : undefined;
        const upstream = await fetch(url, {
          method: typeof body.method === "string" ? body.method : "GET",
          headers,
          ...(forwardedBody === undefined ? {} : { body: forwardedBody }),
        });
        res.writeHead(upstream.status, {
          "content-type": upstream.headers.get("content-type") ?? "",
        });
        res.end(Buffer.from(await upstream.arrayBuffer()));
        return;
      }
      if (path === RAW) {
        const name = String(body.secret);
        const secret = config.secrets[name];
        if (!secret || !config.raw.includes(name)) {
          return reply(res, 403, { error: "raw not allowed" });
        }
        return reply(res, 200, { value: secret.value });
      }
      if (path.startsWith(LLM)) {
        const rest = path.slice(LLM.length);
        const slash = rest.indexOf("/");
        const upstreamName = slash < 0 ? rest : rest.slice(0, slash);
        const suffix = slash < 0 ? "" : rest.slice(slash);
        const upstream = config.upstreams[upstreamName];
        if (!upstream) return reply(res, 403, { error: "upstream not allowed" });
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (typeof value !== "string") continue;
          if (key === "authorization" || key === "host" || key === "content-length") continue;
          headers.set(key, value);
        }
        headers.set("authorization", `Bearer ${upstream.apiKey}`);
        // Abort the upstream fetch when the client goes away (timeout/abort tests), so a
        // pending socket cannot hold the server open or reject after the test finished.
        const controller = new AbortController();
        res.once("close", () => {
          if (!res.writableEnded) controller.abort();
        });
        let forwarded: Response;
        try {
          forwarded = await fetch(`${upstream.baseUrl}${suffix}`, {
            method: req.method ?? "POST",
            headers,
            ...(raw ? { body: raw } : {}),
            signal: controller.signal,
          });
        } catch (error) {
          if (controller.signal.aborted) return;
          return reply(res, 502, { error: "upstream failed" });
        }
        res.writeHead(forwarded.status, {
          "content-type": forwarded.headers.get("content-type") ?? "text/event-stream",
        });
        res.end(Buffer.from(await forwarded.arrayBuffer()));
        return;
      }
      reply(res, 404, { error: "not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const fake: FakeGateway = {
    url: `http://127.0.0.1:${port}`,
    requests,
    // A client that aborted (timeout) leaves its socket open while the upstream fetch is
    // still in flight; close waits for it. Destroy connections so cleanup is immediate.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
  open.push(fake);
  return fake;
}
