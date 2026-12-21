/// <reference path="./js-yaml.d.ts" />
import * as jsYaml from "js-yaml";

interface JsYamlLike {
  load(input: string): unknown;
  dump(input: unknown, options?: { lineWidth?: number; noRefs?: boolean }): string;
}

function getJsYaml(): JsYamlLike {
  const mod = jsYaml as JsYamlLike & { default?: JsYamlLike };
  return typeof mod.load === "function" ? mod : (mod.default as JsYamlLike);
}

export async function createRealYamlHelpers(): Promise<{
  parseYaml: (text: string) => unknown;
  stringifyYaml: (value: unknown) => string;
}> {
  const yaml = getJsYaml();
  return {
    parseYaml: (text: string) => yaml.load(text),
    stringifyYaml: (value: unknown) => yaml.dump(value, { lineWidth: -1, noRefs: true }),
  };
}
