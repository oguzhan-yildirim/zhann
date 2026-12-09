import crypto from "node:crypto";
import http from "node:http";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { APP_MIME_TYPE, APP_TOOLS, createZhannServer, loadAppHtml } from "./mcp-server.js";
import { VERSION } from "./ops.js";

export interface StudioOptions {
  projectDir: string;
  appHtmlPath: string;
  port?: number;
  host?: string;
  flowId?: string;
  open?: boolean;
}

export interface StudioHandle {
  url: string;
  port: number;
  token: string;
  close: () => Promise<void>;
}

const MAX_BODY = 8 * 1024 * 1024;

/**
 * Standalone Studio for hosts that cannot render MCP Apps (Claude Code, Codex,
 * Cursor, Gemini CLI). Serves the same UI on 127.0.0.1 and bridges its tool
 * calls to an in-memory instance of the same MCP server.
 */
export async function startStudio(opts: StudioOptions): Promise<StudioHandle> {
  const server = createZhannServer({ projectDir: opts.projectDir, appHtmlPath: opts.appHtmlPath });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client(
    { name: "zhann-studio", version: VERSION },
    { capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [APP_MIME_TYPE] } } } as Record<string, unknown> }
  );
  await client.connect(clientT);

  const token = crypto.randomBytes(18).toString("hex");
  const host = opts.host ?? "127.0.0.1";
  let port = opts.port ?? 4747;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);

  const httpServer = http.createServer(async (req, res) => {
    try {
      if (!allowedHosts().has(req.headers.host ?? "")) {
        res.writeHead(421, { "content-type": "text/plain" }).end("Misdirected request");
        return;
      }
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      const security = {
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-frame-options": "DENY",
        "cache-control": "no-store",
      };

      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        if (url.searchParams.get("token") !== token) {
          res.writeHead(403, { "content-type": "text/html; charset=utf-8", ...security });
          res.end("<p style='font-family:system-ui'>Open zhann Studio with the link printed in your terminal.</p>");
          return;
        }
        const boot = {
          bridge: "http",
          token,
          projectDir: opts.projectDir,
          flowId: opts.flowId ?? null,
        };
        const html = loadAppHtml(opts.appHtmlPath).replace(
          "</head>",
          `<script>window.__ZHANN__=${JSON.stringify(boot).replace(/</g, "\\u003c")}</script></head>`
        );
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...security });
        res.end(html);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/call") {
        if (req.headers["x-zhann-token"] !== token) {
          res.writeHead(401, { "content-type": "application/json", ...security }).end(JSON.stringify({ error: "bad token" }));
          return;
        }
        const origin = req.headers.origin;
        if (origin && !allowedHosts().has(origin.replace(/^https?:\/\//, ""))) {
          res.writeHead(403, { "content-type": "application/json", ...security }).end(JSON.stringify({ error: "bad origin" }));
          return;
        }
        const body = await readBody(req);
        const { name, arguments: args } = JSON.parse(body) as { name: string; arguments?: Record<string, unknown> };
        if (!(APP_TOOLS as readonly string[]).includes(name)) {
          res.writeHead(403, { "content-type": "application/json", ...security }).end(JSON.stringify({ error: `tool ${name} is not available to the Studio` }));
          return;
        }
        const result = await client.callTool({ name, arguments: { ...(args ?? {}), projectDir: opts.projectDir } });
        res.writeHead(200, { "content-type": "application/json", ...security });
        res.end(JSON.stringify(result));
        return;
      }

      res.writeHead(404, { "content-type": "text/plain", ...security }).end("Not found");
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    const tryListen = (p: number, attemptsLeft: number) => {
      httpServer.once("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && attemptsLeft > 0) tryListen(p === 0 ? 0 : p + 1, attemptsLeft - 1);
        else reject(err);
      });
      httpServer.listen(p, host, () => {
        const addr = httpServer.address();
        if (addr && typeof addr === "object") port = addr.port;
        resolve();
      });
    };
    tryListen(port, 20);
  });

  const url = `http://127.0.0.1:${port}/?token=${token}`;
  if (opts.open) openBrowser(url);

  return {
    url,
    port,
    token,
    close: async () => {
      await new Promise<void>((r) => httpServer.close(() => r()));
      await client.close();
      await server.close();
    },
  };
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function openBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // The URL is printed anyway.
  }
}
