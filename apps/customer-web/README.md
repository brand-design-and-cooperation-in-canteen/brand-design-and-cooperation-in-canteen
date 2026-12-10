# 何世榴顾客端

默认连接门店后厨。先在比赛仓库根目录启动含 PR #37 顾客接口的后台，再在本目录运行：

```sh
npm ci
npm run dev -- --port 5173
```

打开 http://localhost:5173/order 点餐。品牌主页使用 /，独立内容编辑台使用 /admin。Vite 将顾客接口转发到 http://127.0.0.1:3000；如需指定后台地址，请在启动 Vite 前设置 HSL_KITCHEN_ORIGIN。门店模式使用后厨菜单价格，到店结算。

需要独立演示会员优惠与积分时，在本目录的 .env.local 文件写入 VITE_ORDER_MODE=demo 后重新启动或构建。生产部署请将 /api/customer/* 转发至门店后端，将 /、/order 与 /admin 的页面导航交给前端。门店取价和上架状态来自门店 API，独立演示菜单使用编辑台的本地配置。

# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
