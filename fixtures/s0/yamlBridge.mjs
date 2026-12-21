import jsYaml from "js-yaml";

export function loadYaml(input) {
  return jsYaml.load(input);
}

export function dumpYaml(input, options) {
  return jsYaml.dump(input, options);
}
