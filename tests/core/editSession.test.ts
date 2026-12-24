import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRealYamlHelpers } from "../../fixtures/s0/yamlHelper";
import { FastVizEditSession } from "../../src/core/state/editSession";

let parseYaml: (text: string) => unknown;
let stringifyYaml: (value: unknown) => string;

beforeAll(async () => {
  const helpers = await createRealYamlHelpers();
  parseYaml = helpers.parseYaml;
  stringifyYaml = helpers.stringifyYaml;
});

function makeSession(maxHistory = 50): FastVizEditSession {
  return new FastVizEditSession({ parseYaml, stringifyYaml, maxHistory });
}

const SAMPLE_PLOT3D = [
  "schemaVersion: 1",
  "type: plot3d",
  "title: Wave",
  "style: ocean",
  "height: 420",
  "tags:",
  "  - physics",
  "spec:",
  "  z: sin(x) * cos(y)",
  "  customField: keep-me",
  "  finish: glass",
  "",
].join("\n");

describe("FastVizEditSession", () => {
  it("supports open, patchDocument preserving untouched spec, markSaved, revert, and close", () => {
    const session = makeSession();
    const listener = vi.fn();
    const unsub = session.subscribe(listener);

    session.open("FastViz/wave.fastviz", SAMPLE_PLOT3D);
    expect(session.state.filePath).toBe("FastViz/wave.fastviz");
    expect(session.state.dirty).toBe(false);
    expect(session.state.error).toBeNull();
    expect(session.state.draftDoc?.type).toBe("plot3d");
    expect(session.state.canUndo).toBe(false);

    session.patchDocument((doc) => {
      doc.title = "Updated Wave";
      doc.style = "sunset";
      doc.spec.contours = true;
    });
    expect(session.state.dirty).toBe(true);
    expect(session.state.draftDoc?.title).toBe("Updated Wave");
    expect(session.state.draftDoc?.style).toBe("sunset");
    expect(session.state.draftDoc?.spec.contours).toBe(true);
    expect(session.state.draftDoc?.spec.customField).toBe("keep-me");
    expect(session.state.draftDoc?.spec.z).toBe("sin(x) * cos(y)");
    expect(session.state.canUndo).toBe(true);

    const saved = session.state.draftText;
    session.markSaved(saved);
    expect(session.state.dirty).toBe(false);
    expect(session.state.savedText).toBe(saved);

    session.patchDocument((doc) => {
      doc.height = 520;
    });
    expect(session.state.dirty).toBe(true);
    session.revert();
    expect(session.state.dirty).toBe(false);
    expect(session.state.draftDoc?.height).toBe(420);

    session.close();
    expect(session.state.filePath).toBeNull();
    expect(session.state.draftDoc).toBeNull();
    expect(session.state.lastValidDoc).toBeNull();
    expect(listener.mock.calls.length).toBeGreaterThanOrEqual(5);

    unsub();
    const callsBefore = listener.mock.calls.length;
    session.open("FastViz/other.fastviz", SAMPLE_PLOT3D);
    expect(listener.mock.calls.length).toBe(callsBefore);
  });

  it("keeps lastValidDoc untouched on parse/validation errors and exposes error details", () => {
    const session = makeSession();
    session.open("FastViz/wave.fastviz", SAMPLE_PLOT3D);
    const validDoc = session.state.lastValidDoc;
    expect(validDoc).not.toBeNull();

    // Invalid YAML syntax
    session.updateSourceText("schemaVersion: 1\ntype: [broken\n");
    expect(session.state.dirty).toBe(true);
    expect(session.state.draftDoc).toBeNull();
    expect(session.state.lastValidDoc).toEqual(validDoc);
    expect(session.state.error).not.toBeNull();
    expect(session.state.error?.code).toBe("CONFIG_INVALID");

    // Validation error with field
    session.updateSourceText("schemaVersion: 1\ntype: plot\nheight: 99999\nspec:\n  y: x\n");
    expect(session.state.draftDoc).toBeNull();
    expect(session.state.lastValidDoc).toEqual(validDoc);
    expect(session.state.error?.field).toBe("height");
  });

  it("handles undo/redo and respects maxHistory limit", () => {
    const session = makeSession(3);
    session.open("FastViz/wave.fastviz", SAMPLE_PLOT3D);

    for (let i = 1; i <= 5; i += 1) {
      session.patchDocument((doc) => {
        doc.title = `Wave ${i}`;
      });
    }
    expect(session.state.draftDoc?.title).toBe("Wave 5");

    let undoCount = 0;
    while (session.state.canUndo) {
      session.undo();
      undoCount += 1;
    }
    expect(undoCount).toBe(3);
    expect(session.state.draftDoc?.title).toBe("Wave 2");
    expect(session.state.canRedo).toBe(true);

    session.redo();
    expect(session.state.draftDoc?.title).toBe("Wave 3");

    // New edit clears redo stack
    session.patchDocument((doc) => {
      doc.title = "Branch";
    });
    expect(session.state.canRedo).toBe(false);
  });

  it("detects unchanged, updated, and conflicting external disk changes", () => {
    const session = makeSession();
    session.open("FastViz/wave.fastviz", SAMPLE_PLOT3D);

    expect(session.syncExternalChange(SAMPLE_PLOT3D)).toBe("unchanged");

    const updatedDisk = SAMPLE_PLOT3D.replace("title: Wave", "title: Disk Wave");
    expect(session.syncExternalChange(updatedDisk)).toBe("updated");
    expect(session.state.draftDoc?.title).toBe("Disk Wave");
    expect(session.state.dirty).toBe(false);

    session.patchDocument((doc) => {
      doc.title = "Local Draft";
    });
    const conflictingDisk = SAMPLE_PLOT3D.replace("title: Wave", "title: External Edit");
    expect(session.syncExternalChange(conflictingDisk)).toBe("conflict");
    expect(session.state.draftDoc?.title).toBe("Local Draft");
    expect(session.state.dirty).toBe(true);
  });
});
