const typescriptEslint = require("@typescript-eslint/eslint-plugin");
const typescriptParser = require("@typescript-eslint/parser");

module.exports = [
  {
    ignores: ["main.js"],
  },
  {
    files: ["src/**/*.ts", "obsidian/**/*.ts"],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
    plugins: {
      "@typescript-eslint": typescriptEslint,
    },
    rules: {
      ...typescriptEslint.configs.recommended.rules,
      "no-undef": "off",
      "no-restricted-syntax": ["error",
        { selector: "CallExpression[callee.name='eval']", message: "禁止 eval" },
        { selector: "NewExpression[callee.name='Function']", message: "禁止 new Function" },
        { selector: "AssignmentExpression[left.property.name='innerHTML']", message: "禁止 innerHTML" },
        { selector: "AssignmentExpression[left.property.name='outerHTML']", message: "禁止 outerHTML" },
        { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: "禁止 insertAdjacentHTML" },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "obsidian", message: "core 不得依赖 Obsidian。" }],
        patterns: [
          { group: ["three", "three/*"], message: "core 不得依赖 three。" },
          { group: ["**/obsidian/*", "**/render/*", "**/sandbox/*", "**/templates/*"], message: "core 只能依赖 core 内部模块。" },
        ],
      }],
      "no-restricted-globals": ["error", "document", "window"],
    },
  },
  {
    files: ["src/core/runtime/**/*.ts"],
    rules: {
      "no-restricted-globals": "off",
    },
  },
  {
    files: ["src/render/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "obsidian", message: "render 不得依赖 Obsidian。" }],
        patterns: [{ group: ["obsidian/*", "**/obsidian/*"], message: "render 不得依赖 Obsidian。" }],
      }],
    },
  },
  {
    files: ["src/sandbox/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "obsidian", message: "sandbox 不得依赖 Obsidian。" }],
        patterns: [
          { group: ["obsidian/*", "**/obsidian/*"], message: "sandbox 不得依赖 Obsidian。" },
          { group: ["three", "three/*"], message: "sandbox 不得依赖 three。" },
        ],
      }],
    },
  },
  {
    files: ["src/templates/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "obsidian", message: "templates 不得依赖 Obsidian。" }],
        patterns: [{ group: ["obsidian/*", "**/obsidian/*"], message: "templates 不得依赖 Obsidian。" }],
      }],
    },
  },
];
