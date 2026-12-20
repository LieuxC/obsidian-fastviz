interface JsYamlLike {
  load(input: string): unknown;
  dump(input: unknown, options?: { lineWidth?: number; noRefs?: boolean }): string;
}

let cachedYaml: JsYamlLike | null = null;

async function getJsYaml(): Promise<JsYamlLike> {
  if (cachedYaml !== null) return cachedYaml;
  const specifier = "js-yaml";
  const mod = (await import(specifier)) as JsYamlLike & { default?: JsYamlLike };
  cachedYaml = typeof mod.load === "function" ? mod : (mod.default as JsYamlLike);
  return cachedYaml;
}

export async function createRealYamlHelpers(): Promise<{
  parseYaml: (text: string) => unknown;
  stringifyYaml: (value: unknown) => string;
}> {
  const yaml = await getJsYaml();
  return {
    parseYaml: (text: string) => yaml.load(text),
    stringifyYaml: (value: unknown) => yaml.dump(value, { lineWidth: -1, noRefs: true }),
  };
}
