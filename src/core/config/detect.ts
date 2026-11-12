export type SourceForm = { form: "L1"; lines: string[] } | { form: "L2"; text: string };
export type YamlParser = (text: string) => unknown;

export function detectForm(source: string): SourceForm {
  const lines = source.split(/\r?\n/).filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("#") && !trimmed.startsWith("%%");
    });

  if (lines.some((line) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*:/.test(line))) {
    return { form: "L2", text: lines.join("\n") };
  }
  return { form: "L1", lines: lines.map((line) => line.trim()) };
}
