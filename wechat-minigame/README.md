# 《野外攀岩模拟器》微信小游戏工程

本目录为严格遵循 **微信小游戏官方标准（`game.js` + `wx.createCanvas`）** 构建的独立小游戏工程，与根目录电脑端 / Web 端共享同一套攀登物理引擎、操控交互逻辑与 Canvas 2D 渲染器。

## 1. 本地同步构建

在仓库根目录执行：

```bash
npm run build:wx
```

该命令使用 `esbuild` 将 `src/wechat/gameEntry.ts` 及共享核心逻辑库编译同步至 `wechat-minigame/game.js`，并在构建阶段自动剥离 PC 端静态大图（将默认资源表切换为零大图版本），确保主包体积极小（远低于微信 4 MB 主包限制）。

## 2. 在微信开发者工具中运行

1. 打开 **微信开发者工具**，选择 **小游戏** → **导入项目**；
2. 项目目录选择本仓库下的 `wechat-minigame` 文件夹；
3. 将 `project.config.json` 中的 `"appid"` 替换为你的正式小游戏 AppID（本地预览可直接使用游客模式 `touristappid`）；
4. 点击编译即可直接在模拟器或真机预览，操控逻辑（四肢直拖、悬空肢体优先重叠仲裁、拖动重心倾斜与边缘模糊、2点保护、Dyno 蓄力跃抓、底部精准选点条、路书读线、登顶三幕演出）与电脑端 100% 一致。

## 3. 美术资源接入（分包 / CDN 按需加载）

- **本地分包方式**：将美术素材放入 `wechat-minigame/subpackages/artpack_granite/` 并在该目录 `game.js` 的 `SUBPACKAGE_ART_MANIFEST` 中登记路径；
- **CDN 远程方式**：将素材与 `manifest.json` 上传至微信后台配置过的合法 HTTPS 域名，并在 `src/wechat/gameEntry.ts` 中调用 `configureCdnBaseUrl('https://你的域名/artpack')` 后重新运行 `npm run build:wx`；
- **离线降级**：未加载外部大图时，游戏默认使用内置法式清线（Ligne Claire）程序化渲染，首屏零白屏秒开。
