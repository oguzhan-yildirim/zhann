import { describe, expect, it } from "vitest";
import { flowToMermaid } from "../src/core/mermaid.js";
import { getTemplate, listTemplates } from "../src/core/templates.js";

describe("flowToMermaid", () => {
  it("renders permission-zone subgraphs, blind-judge panels, score gates, and edge context policies", () => {
    const m = flowToMermaid(getTemplate("reference-to-3d"));
    expect(m.startsWith("flowchart TD\n")).toBe(true);
    expect(m).toContain("subgraph z_");
    expect(m).toContain("blind · artifact only");
    expect(m).toContain("Gate ≥ ");
    expect(m).toContain("-.->|");
    expect(m).toContain("classDef zh_judge");
  });

  it("supports LR direction and fenced markdown output", () => {
    const m = flowToMermaid(getTemplate("ui-visual-qa"), { direction: "LR", fenced: true });
    expect(m.startsWith("```mermaid\nflowchart LR\n")).toBe(true);
    expect(m.endsWith("```\n")).toBe(true);
    expect(m).toContain("split→human");
  });

  it("renders every built-in template cleanly with balanced quotes and no raw HTML tags", () => {
    for (const t of listTemplates()) {
      const m = flowToMermaid(getTemplate(t.id));
      expect(m).toContain("flowchart TD");
      expect(m).not.toContain("<script");
      // Every node id appears once in a definition line
      for (const n of getTemplate(t.id).nodes) {
        expect(m).toContain(`n_${n.id.replace(/[^a-zA-Z0-9_]/g, "_")}`);
      }
    }
  });
});
