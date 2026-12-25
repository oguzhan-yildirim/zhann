import { describe, expect, it } from "vitest";
import { compileFlow, TARGETS } from "../src/core/compile.js";
import {
  decodeFlowHash,
  encodeFlowHash,
  encodeFlowHashSync,
  exportFlowJson,
  importFlowJson,
  MAX_SHARED_FLOW_BYTES,
} from "../src/core/share.js";
import { getTemplate, listTemplates } from "../src/core/templates.js";
import { validateFlow } from "../src/core/validate.js";

describe("flow sharing (URL hash & JSON import/export)", () => {
  it("round-trips a flow via compressed #flow=z1. hash and full URL", async () => {
    const flow = getTemplate("pr-security-audit");
    const hash = await encodeFlowHash(flow);

    expect(hash.startsWith("#flow=z1.") || hash.startsWith("#flow=v1.")).toBe(true);
    // CompressionStream in Node 22+ shrinks the JSON significantly
    const uncompressed = encodeFlowHashSync(flow);
    expect(hash.length).toBeLessThan(uncompressed.length);

    const decodedFromHash = await decodeFlowHash(hash);
    expect(decodedFromHash?.id).toBe(flow.id);
    expect(decodedFromHash?.nodes).toHaveLength(flow.nodes.length);
    expect(decodedFromHash?.edges).toHaveLength(flow.edges.length);

    const decodedFromUrl = await decodeFlowHash(`https://oguzhan-yildirim.github.io/zhann/${hash}`);
    expect(decodedFromUrl?.name).toBe(flow.name);
    const judge = decodedFromUrl?.nodes.find((n) => n.type === "judge");
    expect(judge?.type === "judge" && judge.data.rubric[0].minScore).toBe(8);
  });

  it("round-trips uncompressed #flow=v1. hashes", async () => {
    const flow = getTemplate("ui-design-to-code");
    const hash = encodeFlowHashSync(flow);
    expect(hash.startsWith("#flow=v1.")).toBe(true);

    const decoded = await decodeFlowHash(hash);
    expect(decoded?.id).toBe("ui-design-to-code");
    expect(decoded?.zones).toHaveLength(1);
  });

  it("returns null on empty, malformed, unknown-version, or schema-invalid hashes", async () => {
    expect(await decodeFlowHash("")).toBeNull();
    expect(await decodeFlowHash("#other=123")).toBeNull();
    expect(await decodeFlowHash("#flow=v9.abc")).toBeNull();
    expect(await decodeFlowHash("#flow=v1.not-valid-base64!!!")).toBeNull();
    expect(await decodeFlowHash("#flow=z1.AAAA")).toBeNull();
    // Valid JSON, invalid Flow schema
    const bad = "#flow=v1." + Buffer.from(JSON.stringify({ hello: "world" })).toString("base64url");
    expect(await decodeFlowHash(bad)).toBeNull();
  });

  it("rejects oversized flows on encode and decode", async () => {
    const flow = getTemplate("reference-to-3d");
    const huge = structuredClone(flow);
    huge.description = "x".repeat(MAX_SHARED_FLOW_BYTES + 1024);
    expect(() => encodeFlowHashSync(huge)).toThrow(/too large/i);
    await expect(encodeFlowHash(huge)).rejects.toThrow(/too large/i);

    const hugeHash = "#flow=v1." + "A".repeat(MAX_SHARED_FLOW_BYTES * 2);
    expect(await decodeFlowHash(hugeHash)).toBeNull();
  });

  it("round-trips exportFlowJson and importFlowJson with strict validation", () => {
    const flow = getTemplate("citation-gated-research");
    const raw = exportFlowJson(flow);
    const imported = importFlowJson(raw);
    expect(imported.id).toBe("citation-gated-research");
    const judge = imported.nodes.find((n) => n.type === "judge");
    expect(judge?.type === "judge" && judge.data.rubric[0]).toMatchObject({
      id: "no-hallucination",
      weight: 0,
      minScore: 9,
    });
    expect(() => importFlowJson('{"not":"a-flow"}')).toThrow();
  });
});

describe("built-in template library (7 templates)", () => {
  it("validates cleanly and compiles to all 5 host targets for every template", () => {
    const templates = listTemplates();
    expect(templates).toHaveLength(7);

    for (const info of templates) {
      const flow = getTemplate(info.id);
      const report = validateFlow(flow);
      expect(report.ok, `Template ${info.id} failed validation: ${JSON.stringify(report.issues)}`).toBe(true);
      expect(report.stats.blindJudges).toBeGreaterThanOrEqual(1);

      for (const target of TARGETS) {
        const compiled = compileFlow(flow, target);
        expect(compiled.files.length, `Template ${info.id} produced no files for ${target}`).toBeGreaterThan(0);
      }
    }
  });
});
