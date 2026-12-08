import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyDocumentTheme, type App } from "@modelcontextprotocol/ext-apps";
import { useApp } from "@modelcontextprotocol/ext-apps/react";
import { Studio } from "./Studio.js";
import type { Bridge } from "./bridge.js";

declare global {
  interface Window {
    __ZHANN__?: { bridge: "http"; token: string; projectDir: string; flowId: string | null };
  }
}

export function Root() {
  return window.__ZHANN__ ? <HttpRoot /> : <McpRoot />;
}

function initialTheme(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("zhann-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // storage may be unavailable
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function HttpRoot() {
  const boot = window.__ZHANN__!;
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("zhann-theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const bridge = useMemo<Bridge>(
    () => ({
      mode: "http",
      canMessage: false,
      async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
        const res = await fetch("/api/call", {
          method: "POST",
          headers: { "content-type": "application/json", "x-zhann-token": boot.token },
          body: JSON.stringify({ name, arguments: args }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
        if (body.isError) throw new Error(body.structuredContent?.error ?? body.content?.[0]?.text ?? `${name} failed`);
        return body.structuredContent as T;
      },
      openLink(url: string) {
        window.open(url, "_blank", "noopener,noreferrer");
      },
    }),
    [boot.token]
  );

  return (
    <Studio
      bridge={bridge}
      projectDir={boot.projectDir}
      initialFlowId={boot.flowId}
      initialRunId={null}
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
    />
  );
}

interface OpenPayload {
  view?: string;
  projectDir?: string;
  flowId?: string | null;
  runId?: string | null;
}

function McpRoot() {
  const [payload, setPayload] = useState<OpenPayload | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("dark");
  const gotResult = useRef(false);

  const { app, isConnected, error } = useApp({
    appInfo: { name: "zhann Studio", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created: App) => {
      created.ontoolresult = (result) => {
        gotResult.current = true;
        const sc = (result.structuredContent ?? {}) as OpenPayload;
        setPayload((prev) => ({ ...(prev ?? {}), ...sc }));
      };
      created.onhostcontextchanged = (ctx) => {
        if (ctx.theme) {
          applyDocumentTheme(ctx.theme);
          setTheme(ctx.theme);
        }
      };
    },
  });

  useEffect(() => {
    if (!app || !isConnected) return;
    const ctx = app.getHostContext();
    if (ctx?.theme) {
      applyDocumentTheme(ctx.theme);
      setTheme(ctx.theme);
    }
    // Entry points launch with {} and may not replay a result; fall back to defaults.
    const t = window.setTimeout(() => {
      if (!gotResult.current) setPayload((p) => p ?? {});
    }, 500);
    return () => window.clearTimeout(t);
  }, [app, isConnected]);

  const call = useCallback(
    async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      if (!app) throw new Error("Not connected to the host yet");
      const merged = payload?.projectDir && args.projectDir === undefined ? { ...args, projectDir: payload.projectDir } : args;
      const res = await app.callServerTool({ name, arguments: merged });
      if (res.isError) {
        const sc = res.structuredContent as { error?: string } | undefined;
        const text = res.content?.find((c) => c.type === "text");
        throw new Error(sc?.error ?? (text && "text" in text ? text.text : `${name} failed`));
      }
      return res.structuredContent as T;
    },
    [app, payload?.projectDir]
  );

  const bridge = useMemo<Bridge>(
    () => ({
      mode: "mcp",
      canMessage: Boolean(app?.getHostCapabilities()?.message),
      call,
      async sendMessage(text: string) {
        if (!app) return;
        await app.sendMessage({ role: "user", content: [{ type: "text", text }] });
      },
      openLink(url: string) {
        void app?.openLink({ url });
      },
    }),
    [app, call]
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (error) {
    return (
      <div className="boot boot--error">
        <strong>Could not connect to the host.</strong>
        <span>{error.message}</span>
      </div>
    );
  }
  if (!isConnected || !payload) {
    return (
      <div className="boot">
        <div className="boot__mark" />
        <span>Opening zhann Studio…</span>
      </div>
    );
  }
  return (
    <Studio
      key={`${payload.projectDir ?? ""}`}
      bridge={bridge}
      projectDir={payload.projectDir ?? ""}
      initialFlowId={payload.flowId ?? null}
      initialRunId={payload.runId ?? null}
      theme={theme}
    />
  );
}
