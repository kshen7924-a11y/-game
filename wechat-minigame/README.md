# 《野外攀岩模拟器》微信小游戏工程

本目录为严格遵循 **微信小游戏官方标准（`game.js` + `wx.createCanvas`）** 构建的独立小游戏工程，与根目录电脑端 / Web 端共享同一套攀登物理引擎、操控交互逻辑与 Canvas 2D 渲染器。

## 1. 本地同步构建

在仓库根目录执行：

```bash
npm run build:wx
```

该命令使用 `esbuild` 将 `src/wechat/gameEntry.ts` 及共享核心逻辑库编译同步至 `wechat-minigame/game.js`，并在构建阶段自动剥离主包内大图，同时将网页端已有美术素材自动优化并同步到以下三个微信官方分包中（主包 < 4 MB，全包 < 30 MB）：

- `subpackages/artpack_granite/`：花岗岩雪岭 4 张地貌岩壁底板 + 10 枚透明通道岩点精灵（自动复用 `public/visual/art-packs/snow-ridge-granite/`）
- `subpackages/artpack_ice/`：极地霜冠冰壁 4 张地貌岩壁底板 + 10 枚透明通道岩点精灵（自动复用 `public/visual/art-packs/frost-crown-ice/`）
- `subpackages/artpack_summits/`：全部 11 条线路专属横幅群山画作（自动复用 `src/assets/images/summit_*.jpg`）

## 2. 在微信开发者工具中运行

1. 打开 **微信开发者工具**，选择 **小游戏** → **导入项目**；
2. 项目目录选择本仓库下的 `wechat-minigame` 文件夹；
3. 将 `project.config.json` 中的 `"appid"` 替换为你的正式小游戏 AppID（本地预览可直接使用游客模式 `touristappid`）；
4. 点击编译即可直接在模拟器或真机预览，UI 与操控逻辑（4 页大厅、线路详情弹窗、11 枚定制徽章、角色设定档案、完整路书系统、深色毛玻璃 HUD、肢体交叠时自动浮现的底部选点条、四肢直拖/悬空优先仲裁/重心倾斜/Dyno 蓄力/2 点保护、登顶三幕演出与坠落复盘）与网页端 1:1 保持一致。

## 3. 第三方美术素材复用与热替换

- **自动复用网页端规范**：直接按照网页端美术目录替换 `public/visual/art-packs/snow-ridge-granite/`、`public/visual/art-packs/frost-crown-ice/` 或 `src/assets/images/summit_*.jpg` 后，重新执行 `npm run build:wx`，即可自动同步至微信分包并生效；
- **徽章 / 角色 / HUD 图标 PNG 热替换**：默认采用 Canvas 1:1 矢量精绘，同时支持通过 `AssetRegistry` 在分包或 CDN manifest 中注册 `badges`、`characters`、`hudIcons`、`stamps` 路径实现零代码热替换；
- **CDN 远程方式**：若后续素材超过微信 30 MB 总包上限，可将素材与 `manifest.json` 上传至微信后台配置过的合法 HTTPS 域名，并在 `src/wechat/gameEntry.ts` 中调用 `configureCdnBaseUrl('https://你的域名/artpack')` 后重新运行 `npm run build:wx`；
- **离线降级**：分包未加载前自动使用内置程序化视觉与矢量精绘，首屏零白屏秒开。
