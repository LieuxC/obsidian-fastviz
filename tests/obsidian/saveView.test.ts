import { describe, expect, it } from "vitest";
import type { MarkdownSectionInformation } from "obsidian";
import { replacePlot3DBlock, replacePlotBlock } from "../../src/core/config/replacePlot3DBlock";

function section(lineStart: number, lineEnd: number): MarkdownSectionInformation {
  return { text: "", lineStart, lineEnd };
}

describe("replacePlot3DBlock", () => {
  it("updates only the body of a matching fenced plot3d block", () => {
    const source = [
      "before",
      "```plot3d",
      "z: sin(x)*cos(y)",
      "x: [-3.14, 3.14]",
      "```",
      "after",
    ].join("\n");
    const result = replacePlot3DBlock(
      source,
      section(1, 4),
      "z: sin(x)*cos(y)\nx: [-3.14, 3.14]",
      "z: sin(x)*cos(y)\nview:\n  yaw: -40",
    );

    expect(result.matched).toBe(true);
    expect(result.content).toBe([
      "before",
      "```plot3d",
      "z: sin(x)*cos(y)",
      "view:",
      "  yaw: -40",
      "```",
      "after",
    ].join("\n"));
  });

  it("preserves nested indentation and CRLF line endings", () => {
    const source = [
      "- item",
      "  ~~~plot3d",
      "  z: x^2",
      "  ~~~",
    ].join("\r\n");
    const result = replacePlot3DBlock(source, section(1, 3), "z: x^2", "z: x^2\nview:\n  yaw: 10");

    expect(result.matched).toBe(true);
    expect(result.content).toBe([
      "- item",
      "  ~~~plot3d",
      "  z: x^2",
      "  view:",
      "    yaw: 10",
      "  ~~~",
    ].join("\r\n"));
  });

  it("leaves the document unchanged if the block was edited or its fence changed", () => {
    const edited = ["```plot3d", "z: x^2 + 1", "```"].join("\n");
    const bodyMismatch = replacePlot3DBlock(edited, section(0, 2), "z: x^2", "z: x^2\nview: {}");
    expect(bodyMismatch).toEqual({ content: edited, matched: false });

    const fenceMismatch = replacePlot3DBlock(
      ["```plot3d", "z: x^2", "~~~"].join("\n"),
      section(0, 2),
      "z: x^2",
      "z: x^2\nview: {}",
    );
    expect(fenceMismatch.matched).toBe(false);
    expect(fenceMismatch.content).toBe("```plot3d\nz: x^2\n~~~");
  });

  it("replaces 2D plot blocks when language is set to plot", () => {
    const source = ["```plot", "sin(x)", "```"].join("\n");
    const result = replacePlotBlock(source, section(0, 2), "sin(x)", "y: sin(x)\nstyle: ocean", "plot");
    expect(result.matched).toBe(true);
    expect(result.content).toBe(["```plot", "y: sin(x)", "style: ocean", "```"].join("\n"));
  });

  it("replaces only the second of two identical blocks and preserves every surrounding byte including mixed EOL and adjacent fences", () => {
    const prefix = "# Title\n```plot3d\nz: sin(x)\n```\n";
    const secondOpen = "  ```plot3d\r\n";
    const secondBody = "  z: sin(x)\r\n";
    const secondClose = "  ```\r\n";
    const suffix = "```plot\ny: cos(x)\n```";
    const doc = prefix + secondOpen + secondBody + secondClose + suffix;

    // Lines: 0="# Title", 1="```plot3d", 2="z: sin(x)", 3="```", 4="  ```plot3d", 5="  z: sin(x)", 6="  ```", 7="```plot", ...
    const result = replacePlotBlock(
      doc,
      section(4, 6),
      "z: sin(x)",
      "z: sin(x)\nview:\n  yaw: 20",
      "plot3d",
    );
    expect(result.matched).toBe(true);
    const expected = prefix
      + secondOpen
      + "  z: sin(x)\r\n  view:\r\n    yaw: 20\r\n"
      + secondClose
      + suffix;
    expect(result.content).toBe(expected);
  });

  it("rejects language mismatch, fence injection in replacement, and stale section spanning adjacent fences", () => {
    const langDoc = ["```plot", "y: x", "```"].join("\n");
    expect(replacePlotBlock(langDoc, section(0, 2), "y: x", "y: x\nstyle: ocean", "plot3d"))
      .toEqual({ content: langDoc, matched: false });

    const validDoc = ["```plot3d", "z: x", "```"].join("\n");
    expect(replacePlotBlock(validDoc, section(0, 2), "z: x", "z: x\n```\ninjected", "plot3d"))
      .toEqual({ content: validDoc, matched: false });

    const adjacentDoc = ["```plot3d", "z: x", "```", "```plot3d", "z: y", "```"].join("\n");
    expect(replacePlotBlock(adjacentDoc, section(0, 5), "z: x\n```\n```plot3d\nz: y", "z: x", "plot3d"))
      .toEqual({ content: adjacentDoc, matched: false });
  });
});
