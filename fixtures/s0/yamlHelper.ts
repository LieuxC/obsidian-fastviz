import { dumpYaml, loadYaml } from "./yamlBridge.mjs";

export async function createRealYamlHelpers(): Promise<{
  parseYaml: (text: string) => unknown;
  stringifyYaml: (value: unknown) => string;
}> {
  return Promise.resolve({
    parseYaml: (text: string) => loadYaml(text),
    stringifyYaml: (value: unknown) => dumpYaml(value, { lineWidth: -1, noRefs: true }),
  });
}
