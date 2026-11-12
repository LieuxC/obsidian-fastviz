# 决策记录

## D00：ESLint 配置入口

规格以 `.eslintrc.cjs` 描述 ESLint 配置。当前依赖为 ESLint 10，它只读取 flat config，因此保留 `.eslintrc.cjs` 作为配置模块，并通过 `eslint.config.mjs` 加载；目录边界规则按 flat config 的 `files` 范围配置。这样可以使用当前稳定版并保持 `npm run lint` 可执行。

## D01：零刻度文本

§12.8 的 `formatTick` 示例实现会将 `formatTick(-0.0000001, 0.5)` 格式为 `"0.0"`，但 T01 验收明确要求结果为 `"0"`。实现遵循验收结果：正零和负零都输出 `"0"`。

## D02：表达式白名单属性检查

§6.7 要求白名单查询使用 `Object.hasOwn`，以拒绝 `constructor`、`__proto__` 等继承属性。该 API 的 TypeScript 类型定义属于 ES2022，因此将 `tsconfig.json` 的库类型从 ES2020 调整为 ES2022；编译目标仍为 ES2020。
