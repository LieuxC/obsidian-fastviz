import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  {
    ignores: ["main.js"],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.ts", "obsidian/**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["src/render/ui/__compliance_probe__.ts"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "CallExpression[callee.name='eval']", message: "禁止 eval" },
        { selector: "NewExpression[callee.name='Function']", message: "禁止 new Function" },
        { selector: "AssignmentExpression[left.property.name='innerHTML']", message: "禁止 innerHTML" },
        { selector: "AssignmentExpression[left.property.name='outerHTML']", message: "禁止 outerHTML" },
        { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: "禁止 insertAdjacentHTML" },
        { selector: "CallExpression[callee.name='createElement']", message: "请使用 Obsidian 的 createEl / createDiv / createSpan" },
        { selector: "CallExpression[callee.property.name='createElement']", message: "请使用 Obsidian 的 createEl / createDiv / createSpan" },
        { selector: "CallExpression[callee.name='createElementNS']", message: "请使用 Obsidian 的 createSvg" },
        { selector: "CallExpression[callee.property.name='createElementNS']", message: "请使用 Obsidian 的 createSvg" },
        { selector: "AssignmentExpression[left.object.property.name='style']", message: "禁止直接赋值 .style，静态样式请写入 styles.css，动态变量请使用 applyCssProps / setCssProps" },
        { selector: "CallExpression[callee.object.property.name='style'][callee.property.name='setProperty']", message: "禁止直接调用 .style.setProperty，请使用 applyCssProps / setCssProps" },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "obsidian", message: "core 不得依赖 Obsidian。" }],
          patterns: [
            { group: ["three", "three/*"], message: "core 不得依赖 three。" },
            { group: ["**/obsidian/*", "**/render/*", "**/sandbox/*", "**/templates/*"], message: "core 只能依赖 core 内部模块。" },
          ],
        },
      ],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    ignores: ["src/core/runtime/**/*.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        "document",
        "window",
        {
          name: "app",
          message: "Avoid using the global app object. Instead use the reference provided by your plugin instance.",
        },
        {
          name: "fetch",
          message: "Use the built-in `requestUrl` function instead of `fetch` for network requests in Obsidian.",
        },
        {
          name: "localStorage",
          message: "Prefer `App#saveLocalStorage` / `App#loadLocalStorage` functions to write / read localStorage data that's unique to a vault.",
        },
      ],
    },
  },
  {
    files: ["src/render/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "obsidian", message: "render 不得依赖 Obsidian。" }],
          patterns: [{ group: ["obsidian/*", "**/obsidian/*"], message: "render 不得依赖 Obsidian。" }],
        },
      ],
    },
  },
  {
    files: ["src/sandbox/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "obsidian", message: "sandbox 不得依赖 Obsidian。" }],
          patterns: [
            { group: ["obsidian/*", "**/obsidian/*"], message: "sandbox 不得依赖 Obsidian。" },
            { group: ["three", "three/*"], message: "sandbox 不得依赖 three。" },
          ],
        },
      ],
    },
  },
  {
    files: ["src/templates/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "obsidian", message: "templates 不得依赖 Obsidian。" }],
          patterns: [{ group: ["obsidian/*", "**/obsidian/*"], message: "templates 不得依赖 Obsidian。" }],
        },
      ],
    },
  },
];
