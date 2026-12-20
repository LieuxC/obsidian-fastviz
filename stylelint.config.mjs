/** @type {import("stylelint").Config} */
export default {
  extends: ["stylelint-config-obsidianmd"],
  rules: {
    "declaration-no-important": true,
    // Keep page-break-inside for print without triggering doiuse "multicolumn" on break-inside
    "property-no-deprecated": [
      true,
      {
        ignoreProperties: ["page-break-inside"],
      },
    ],
  },
};
