/**
 * 微信小游戏分包入口：artpack_granite
 *
 * 使用说明（第三方美术合并指南）：
 * 1. 将压缩后的 PNG / WebP / JPG 贴图放入本分包目录（如 `assets/bg_wall_tile.png`）
 *    或上传至微信合法 HTTPS CDN 域名；
 * 2. 在下方 `SUBPACKAGE_ART_MANIFEST` 中填入相对路径（如 `subpackages/artpack_granite/assets/...`）
 *    或完整 HTTPS URL；
 * 3. 主包调用 `wx.loadSubpackage({ name: 'artpack_granite' })` 后会自动触发本脚本，
 *    将贴图无感注入共享渲染引擎；若未填写路径，游戏自动使用高清程序化 Ligne Claire 矢量渲染。
 */

const SUBPACKAGE_ART_MANIFEST = {
  routeOverrides: {
    // 示例（合并真实美术素材时取消注释并填写路径）：
    // granite: {
    //   background: {
    //     sky: 'subpackages/artpack_granite/assets/bg_sky.jpg',
    //     wallTile: 'subpackages/artpack_granite/assets/bg_wall_tile.png',
    //   },
    // },
  },
};

if (typeof globalThis.registerSubpackageArtManifest === 'function') {
  globalThis.registerSubpackageArtManifest(SUBPACKAGE_ART_MANIFEST);
}
