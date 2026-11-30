# 《野外攀岩模拟器》项目全量设计、交互与第三方美术合并交接文档

> **适用对象**：第三方美术制作团队、技术美术（TA）及负责美术资源合入的前端/客户端开发工程师  
> **文档版本**：v1.0（基于当前全量测试通过版本梳理）  
> **配套美术清单**：具体每张贴图的尺寸、格式、命名与优先级请同步参阅同目录下的 `docs/FINAL_ART_ASSET_DELIVERY_SPEC.md`

---

## 一、项目总览与技术架构

### 1.1 产品定位
**《野外攀岩模拟器》** 是一款 2.5D 竖屏/全屏物理生存攀岩游戏（Web SPA，兼容 PC 桌面端与手机移动端触屏）。玩家通过直接拖拽四肢与腰部重心，在真实世界名峰取材的 11 条大岩壁线路及「今日神山」每日挑战中完成读线、选点、重心博弈、打岩钉保护、擦镁粉防滑与极限登顶。

核心视觉采用**双轨制**：
- **局内攀爬层**：法比清线连环画（*Cairn* / Ligne Claire）风格 + 写实矿物质感，中级及以上线路关闭 UI 颜色提示，强调“看岩壁造型与岩点质感”读线。
- **登顶与完攀演出层**：写实浪漫主义高山绘景 + 光学级三幕式拉远镜头。

### 1.2 技术栈与运行环境
| 项目 | 配置 / 版本 | 说明 |
| :--- | :--- | :--- |
| 前端框架 | React 19 + TypeScript 5.x | 函数式组件 + Hooks，主循环基于 `requestAnimationFrame` |
| 构建工具 | Vite 8 (`@vitejs/plugin-react`) | 静态资源打包请使用 ES `import` 导入，切勿写硬编码字符串路径 |
| 样式方案 | Tailwind CSS v4 (`@tailwindcss/vite`) | 覆盖层 UI 与 HUD 采用 Tailwind 原子类 |
| 渲染引擎 | HTML5 Canvas 2D | 全屏自适应 DPR 渲染（`renderGameFrame`），不依赖 WebGL/Three.js |
| 音效与触觉 | Web Audio API + Vibration API | 100% 程序合成环境音与物理触发音效，无外部 MP3/OGG 依赖 |
| 图标库 | `lucide-react` | 未替换美术图标时的 UI 回退图标 |

常用开发与验收命令：
```bash
npm install        # 安装依赖
npm run dev        # 启动本地开发服务（默认端口 3000）
npm run lint       # TypeScript 类型全量校验（tsc --noEmit）
npm run build      # 生产构建（输出 dist/）
```

### 1.3 核心代码目录结构与职责映射
```text
src/
├── App.tsx                       # 游戏总控：状态机、60fps 主循环、输入交互、存档与 ArtAssetManifest 类型定义
├── index.css                     # 全局样式、字体与 HUD 呼吸灯/脉冲动效
├── components/
│   ├── TitleOverlay.tsx          # 主菜单（线路选择 / 装备配装 / 角色设定 / 成就徽章 4 Tab）
│   ├── IntroStillnessOverlay.tsx # 开攀前 3 秒「岩间静谧」仪式感过场层
│   ├── GameHUD.tsx               # 局内 HUD（顶部状态/耐力条、侧边工具、底部可选精准控制栏、路书控制）
│   ├── SummitOverlay.tsx         # 登顶三幕演出（先驱铭文 → 登顶哲语 → 完攀评级报告）及坠落诊断面板
│   ├── ClimbBadge.tsx            # 11 枚线路仪式感徽章组件（支持 PNG 替换 + SVG 回退）
│   └── AltitudeDifficultyChart.tsx # 12 段海拔难度曲线图（点击可预览对应岩壁区段）
├── game/
│   ├── types.ts                  # 全局核心数据结构定义
│   ├── mountain.ts               # 11 条路线 + 每日挑战配置、程序岩壁/岩点/露营台/干扰线生成、完攀评估算法
│   ├── ik.ts                     # 2D 两段骨骼 IK 求解、抓握合法性判定、重心/受力/耐力/打滑/跃抓物理引擎
│   ├── controlHandles.ts         # 肢体/重心手柄布局、重叠扇出避让、悬空肢体优先与方向拖拽消歧算法
│   ├── renderer.ts               # Canvas 2D 主渲染管线（分层绘制天空、岩壁、岩点、道具、角色、气象与手柄）
│   ├── audio.ts                  # Web Audio 合成引擎（风雪雨、抓握、岩钉、镁粉、心跳、呼吸、落冰、登顶和弦）
│   └── physicsDebugOverlay.ts    # 开发模式物理调试覆盖层（仅 DEV 可用）
├── visual/                       # ★ 第三方美术合并核心目录 ★
│   ├── AssetRegistry.ts          # 【唯一资产注册中心】所有美术槽位读写、覆写、订阅与默认回退映射
│   ├── artPackAssets.ts          # 地貌包解码缓存（岩壁场景、10 类岩点、状态叠层、特殊点、单关自动免染色）
│   ├── characterArtAssets.ts     # 人物骨骼部件贴图解码、锚点/骨骼规格与绘制辅助
│   ├── characterRenderer.ts      # 攀岩者渲染（支持逐部件 PNG 替换、2.5D 动态投影、重心形变模糊与程序回退）
│   ├── holdSprites.ts            # 语义岩点精灵绘制、裂纹/镁粉/潮湿状态叠层与特殊点渲染
│   ├── scenePresentation.ts      # 起攀台/主壁/顶峰近景拼接渲染、读线背景压暗与登顶广角覆层
│   ├── routeArtThemes.ts         # 11 条路线专属色调、氛围参数与登顶远景绑定
│   ├── routeAmbientDetails.ts    # 11 条路线专属环境细节动效（飞鸟/落叶/水雾/星尘/极光/雪羽等）
│   ├── summitEndingImages.ts     # 11 张登顶广角图静态 ES 导入
│   ├── summitSequence.ts         # 登顶光学拉远相机曲线（C² 五次缓动）与顶峰站姿编排
│   ├── vfxArtAssets.ts           # 天气/粒子/交互 VFX 贴图解码与绘制
│   ├── weatherTransitions.ts     # 气象锋面扫屏过渡特效
│   └── worldPropsArt.ts          # 岩钉/Climbot/露营帐/玛尼堆/峭壁草木等道具贴图解码与绘制
└── assets/images/                # 当前内置的 11 张登顶广角初版 JPG
visual/art-packs/                 # 当前内置的 2 套公共地貌初版 PNG（snow-ridge-granite / frost-crown-ice）
```

---

## 二、游戏主流程与状态机

游戏由 `GamePhase` 驱动，共 4 个核心主状态及若干子状态：

```text
[TITLE_MENU 主菜单]
   │ 选择线路 + 配装 + 角色性别/皮肤/昵称 → 点击出发
   ▼
[PLAYING 攀爬局内]
   ├─ 子状态 1：IntroStillness（3 秒「岩间静谧」入场过场，0.55s 后可跳过，期间锁定操控防误触）
   ├─ 子状态 2：ReadingRoute（路书读线暂停态，Tier >= 3 开启；冻结物理计时，可上下览壁并按序标点）
   ├─ 子状态 3：Active Climbing（实时物理攀爬：拖拽肢体/重心、打钉、擦粉、甩臂、应对突发气象）
   ├─ 子状态 4：DynoFlight（腾空跃抓飞行弧线，期间屏蔽指针输入，落地判定抓稳或冰湿打滑）
   └─ 子状态 5：Falling / RopeCatch（支撑点 < 2 或力竭脱手触发坠落）
         ├─ 有岩钉保护 → 绳索弹性制动（RopeCatch）→ 扣体力、回弹挂绳 → 恢复可控或弹出救援
         └─ 无有效保护 / 体力归零 / 徒手模式 → 进入 [FALLEN]
   │
   ├─ 坠落失败 ──► [FALLEN 坠落结算]（显示精确死因诊断 + 可返回最近露营台复活 / 复盘路书 / 重开）
   └─ 手抓顶峰岩台（y <= summitLedge.y + 12）──► [SUMMIT 登顶演出]
         ├─ Stage 1: PAN_REVEAL（镜头平滑光学拉远至整座山体全景）
         ├─ Stage 2: PIONEER_REVEAL（展示路线徽章与先驱铭文，点击推进）
         ├─ Stage 3: QUOTE_REVEAL（展示登顶哲语，点击推进）
         └─ Stage 4: MODAL_READY（完攀综合评级报告、轨迹回放、解锁徽章、进入下一关）
```

---

## 三、核心玩法设计体系

### 3.1 11 条真实线路与每日挑战
所有线路均由固定 `seed` 程序化生成，确保同一关地形可复现、可反复研究路书：

| Tier | `routeId` | 中文名 | 原型名峰 | 难度 | 高度 | 地貌色系 (`palette`) | 默认岩钉/镁粉 | 教学 / 路书 / 干扰策略 |
| :---: | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | `kids` | 天鹅岩缓壁 | Swan Slab | 5.4 | 24m | `granite` | 6 / 4 | 基础 5 步教学；开启岩点颜色/文字提示；无路书 |
| 2 | `intro` | 白马岩脊 | Whitehorse Ledge | 5.6 | 35m | `granite` | 6 / 4 | 进阶 4 步教学（松手/重心/甩臂）；开启岩点提示；无路书 |
| 3 | `beginner` | 皇家拱门 | Royal Arches | 5.7 | 45m | `granite` | 6 / 4 | **关闭岩点提示**，开启路书读线；出现远景装饰线与分岔 |
| 4 | `beginner-plus` | 高危悬廊 | High Exposure | 5.8 | 52m | `ridge` | 7 / 5 | 屋檐反扣难点 + 细雨脆岩 + 预置生锈旧岩钉 |
| 5 | `intermediate` | 蛇脊壁 | Snake Dike | 5.9 | 62m | `ridge` | 7 / 5 | 垂直岩脉 + 阵雨 + 绕行/捷径耐力博弈分岔 |
| 6 | `intermediate-plus` | 月光拱壁 | Moonlight Buttress | 5.10b | 75m | `slate` | 8 / 5 | 红砂岩指缝大墙 + 暴雨浓雾 |
| 7 | `advanced` | 魔鬼塔裂隙 | Durrance Route | 5.10d | 88m | `slate` | 8 / 5 | 六棱柱直裂隙 + 钥匙孔摆荡桥 + 高空碎雪 |
| 8 | `advanced-crux` | 莲花塔南壁 | Lotus Flower Tower | 5.11c | 100m | `slate` | 9 / 6 | 百米孤塔连续横移 + 冰雨风雪 + 虚假诱饵支线 |
| 9 | `master-1` | 艾格峰北壁 | Heckmair Route | 5.12a | 112m | `glacial` | 9 / 6 | **大师级全壁伪装岩脉** + 虚假黄金高速陷阱 + 暴雪落冰 |
| 10 | `master-2` | 马特洪峰北壁 | Schmid Route | 5.12d | 128m | `glacial` | 9 / 6 | 极寒北壁 + 密集多分支伪装 + 强横风白化 |
| 11 | `master-3` | 黎明之墙 | The Dawn Wall | 5.13c | 145m | `glacial` | 10 / 6 | 终极 145m 绝壁挑战 |
| Daily | 动态模板 | 今日神山 | 按日期哈希生成 | 5.8–5.12a | 动态 | 动态 | 动态 | 每日刷新种子，独立完成记录与路书存储 |

> **关键规则**：`tier < 3` 时显示辅助提示（岩点可达色圈与说明）；`tier >= 3` 关闭辅助提示，玩家必须依赖**美术岩点形态、光泽、裂纹、冰雪覆层**自主读线！

### 3.2 岩点类型与受力方向体系
关卡生成器将岩点分为 4 个逻辑角色：`core_path`（核心通天路径）、`master_decoy_path`（大师级死胡同陷阱）、`decorative_dead_end`（外侧不可达装饰脉）、`far_distractor`（远侧岩面伪装点）。

游戏内共有 **9 种功能岩点**（`HoldType`）：
1. **`jug`（稳固抓点）**：稳定性最高、低耐力消耗，大弧面好抓。
2. **`crack`（岩缝支点）**：中等稳固，技术线路主力支点。
3. **`crimp`（小指点）**：薄边小点，耐力消耗高、易触发手部过载。
4. **`ledge`（安全平台）**：唯一允许多个肢体共享的宽大岩台，可用于休整与露营。
5. **`ice`（冰霜岩面）**：未涂镁粉时极易打滑，跃抓落点存在脱手风险。
6. **`fragile`（风化脆岩）**：持续承重会依次触发 1→2→3 阶段裂纹与碎裂警告音，最终彻底崩塌（`hold.broken = true`）。
7. **`spring`（蹬跃踏点）**：脚踩时为手部跃抓提供蓄力加速与额外伸展距离，且容易触发「高脚挂蹬」。
8. **`swing`（摆荡抓点）**：手抓时立即恢复耐力（普通抓 `+5`、跃抓 `+6`）、赋予温和横向摆荡感与 `4.5s` 摆荡增幅。
9. **`tremor`（颤动支点）**：踩握时会随停留时间加剧共振（附带音效、微震与紫色岩尘），停留过久将被直接震落。

同时支持 **4 种抓握受力方向**（`gripKind`）：
- `downpull`：常规下压/下拉点。
- `sidepullLeft`：左侧拉点，重心偏右（`leanBias = +1`）可获得 `1.24x` 稳定增益，偏左则惩罚至 `0.66x`。
- `sidepullRight`：右侧拉点，重心偏左（`leanBias = -1`）最佳。
- `undercling`：反扣点，需双脚高位顶撑压迫获得 `1.22x` 稳定增益，缺脚支撑极易脱手。

### 3.3 装备配装与徒手模式（`LOADOUT_OPTIONS`）
| 配装 ID | 名称 | 岩钉修正 | 镁粉修正 | 耐力消耗倍率 | 特殊机制 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `light` | 轻装速攀 | -2 | -1 | `0.86x` | 轻量高效，适合熟悉线路的进阶玩家 |
| `balanced` | 均衡标准 | 0 | 0 | `1.00x` | 默认推荐配置 |
| `heavy` | 重装安全 | +2 | +1 | `1.10x` | 容错率高，适合开荒高难线路 |
| `free-solo` | 徒手攀登 | 禁用 (0) | 禁用 (0) | `0.50x` | 无岩钉/无镁粉/无露营台复活，坠落直接失败；**登顶直接授予 SSS 传奇评级** |

### 3.4 生存资源、地形交互与动态气象
- **耐力（Stamina）与体力（Health）**：抓握难度高、单手悬吊、跨距过大或逆风会加速耐力流失；在露营台/安全平台可自动回耐，三点稳固且有脚踩点时可执行**「甩臂（Shake Out）」**快速缓解单手疲劳与回耐；耐力归零会导致承重最重的手部脱手。坠落被岩钉拉住时会按坠落高度扣除体力，体力归零即判失败。
- **岩钉（Piton）与回收**：攀爬中可在当前位置打入岩钉作为坠落保护锚点；靠近已打入的非生锈岩钉（距离 `<= 74px`）时点击该岩钉可**回收 +1**。中高级线路还会刷新**生锈旧岩钉**（部分可靠、部分会崩断）。
- **遗落补给包（WallSupplyCache）**：`tier >= 2` 侧壁刷新可绕道拾取的岩钉包或避风镁粉袋。
- **露营台检查点（Bivouac Ledge）**：抵达后自动存档检查点并补给 `+2 岩钉`、`+1 镁粉`（徒手模式仅可喘息不存盘）。
- **动态气象与突发事故**：随海拔高度平滑切换 `clear / mist / rain / snowstorm`，高难线路定时触发**强横风（crosswind_gust）**、**高空落冰（icefall）**、**白化暴雪（whiteout_squall）**三类带预警条的突发事件，并偶发**短暂阳光窗口（MicroWeatherWindow）**降低消耗。

### 3.5 路书读线（Roadbook）与完攀评级
- `tier >= 3` 支持随时进入**路书读线**（暂停物理）：玩家可滑动/滚轮上下览壁，点击岩点串联路线序列（`betaPins`），支持撤销、清空、保存至本地最多 3 个版本槽位（`v1/v2/v3`），并可在岩壁上叠加**上次试攀轨迹、耐力危险点与坠落热点环**进行复盘。
- 实际攀爬中按路书顺序命中岩点会触发**「路书连贯心流」**，降低消耗并提升评分。
- 登顶后 `evaluateClimbAssessment` 根据平均余耐、每 10 米耗耐、关键动作失误率、坠落次数、攀登风格（`onsight` 一次视线登顶 / `redpoint` 红点 / `summit` 登顶）以及路线密度综合评出 **实测 YDS 难度档位** 与 **SSS / S+ / S / A / B / C** 综合等级。

---

## 四、物理引擎与 2D 逆向运动学（IK）核心红线

> **致第三方开发人员**：合入美术资源时**严禁改动物理求解与骨骼常量**，所有人物部件精灵必须严格对齐以下几何尺寸与锚点逻辑。

### 4.1 世界坐标系与骨骼常量
- **比例尺**：`PIXELS_PER_METER = 30`（每爬升 `30px` 对应 `+1m` 海拔）。
- **坐标方向**：`x = 0` 为山体中轴，向右为正；`y = 0` 为大本营底部，**向上攀爬 `y` 为负值**（顶峰位于 `y = -route.heightM * 30`）。
- **人物骨骼常量（`src/game/ik.ts`）**：
  - 躯干高度：`TORSO_HEIGHT = 44`，半肩宽：`SHOULDER_HALF_W = 13`，半髋宽：`HIP_HALF_W = 10`
  - 手臂：`ARM_UPPER = 30`，`ARM_LOWER = 30`（最大伸展 `ARM_MAX_REACH = 60`）
  - 腿部：`LEG_UPPER = 32`，`LEG_LOWER = 32`（最大伸展 `LEG_MAX_REACH = 64`）
  - 重心手调偏移限制（`clampPelvisOffset`）：横向 `[-26, +26]`，纵向 `[-22, +22]`

### 4.2 不可破坏的物理不变量
1. **零上冲原则（Zero Upward Impulse Y）**：常规抓握、松手、甩臂或拖拽肢体均严禁向 `torsoVel.y` 注入向上初速度，攀爬移动完全由重心平衡与两段骨骼约束驱动。
2. **两点支撑保护**：拖拽已抓握的肢体时，若松开会导致剩余有效支点 `< 2` 或双手归零（非休息台状态），系统自动锁定原抓握点，仅允许直接拖到新岩点后再切换，防止误拖直接坠落。
3. **同点防刷保护**：`evaluateHoldGrab` 拒绝抓取当前肢体已占用的岩点；`attemptGrabHold` 遇到同点时静默复位，不计步数、不叠连击、不触发摆荡回耐。
4. **坠落/跃抓输入拦截门**：`climber.isFalling || climber.dynoFlight` 期间，所有指针移动与肢体控制强制屏蔽，严防空中异常速度突变。
5. **高脚挂蹬（High-Step）与连攀心流（Flow Combo）**：脚部单次抬升 `>= 20px` 且落在 `torsoPos.y + 18` 以上稳固点触发回耐 `+3` 并减缓手部疲劳；`2.9s` 内连续有效抓握叠加连攀心流（最高 `×8`，`>= 3` 享 `-10%` 省耐）。

---

## 五、全端交互与操控逻辑设计

### 5.1 核心操控模式（拖拽优先 + 底部精密选点辅助）
- **直接拖拽（主交互）**：按住角色手/脚关节直接拖向目标岩点，进入吸附半径自动磁吸并实时显示可行性/负载反馈，松手完成抓握；按住腰部安全带重心环拖拽可精细调整骨盆偏移与身体倾角。
- **底部精密控制栏（附加辅助）**：位于屏幕底部的 `[左手 / 右手 / 重心 / 左脚 / 右脚]` 按钮始终作为补充工具保留；当肢体重合或单手微操不便时，玩家可点击任意节点按钮锁定操作对象，再在画布上点选目标岩点或放大热区拖拽。
- **双击快捷动作**：
  - 双击已抓握的手/脚关节（或将其拖至岩壁空白处松手）→ **独立松开该支点**。
  - 双击腰部重心环 → **一键重心回中**（恢复智能重心调节）。
- **岩壁视野窥视**：在岩壁空白处上下滑动可临时上下窥视岩壁（松手回弹；路书模式下保持视野）。

### 5.2 肢体重合智能消歧与腰部避让（`src/game/controlHandles.ts`）
当双脚、双手或手脚与重心位置贴近重合时，系统自动执行四层消歧：
1. **悬空肢体绝对优先**：若重合的候选肢体中同时存在悬空肢体（`holdId === null`）与抓握中肢体（`holdId !== null`），在无底部显式指定时**强制优先选中悬空肢体**，彻底消除重合误抓已支撑手脚的痛点。
2. **扇出分离渲染**：重合节点在渲染层沿外侧方向微微扇出展开手柄圆环（仅视觉手柄与点击热区微偏移，不改变物理骨骼坐标）。
3. **腰部重心自动避让**：腰部控制环自动探测并向空旷一侧（左/右）避让偏移，避免被双脚或双手遮挡。
4. **方向拖拽消歧**：若候选点仍难区分，等待指针移动超过阈值后，根据拖拽矢量与各候选肢体的可达岩点方向自动判定意图肢体。

### 5.3 移动端深度优化与体验反馈
- **高刷屏低延迟采样**：`handlePointerMove` 优先读取 `getCoalescedEvents()` 最新子帧坐标，并在触控拖拽时叠加受限的 `getPredictedEvents()` 微量前向预测；缓存 `canvasRect` 避免高频触发浏览器同步回流。
- **基于设备 DPI 与小屏尺寸的动态热区补偿**：根据 `devicePixelRatio`、视口短边、相机缩放与手指接触面积动态计算肢体点击半径、重合区分半径与岩点吸附半径，并同步放宽移动端跃抓蓄力的防漂移容差（`62px`）。
- **防拇指遮挡上移准星**：移动端拖拽肢体时，瞄准点随拖出距离平滑上移（`32 / zoom` px），确保目标岩点不被手指挡住。
- **单脚支撑呼吸灯提示**：无论是双击松脚还是拖至空处松脚，只要松开后仅剩单脚支撑，系统会自动在 `56px` 极短半径内检测附近合适踩点，并通过 HUD 呼吸灯提示玩家尝试踩上。
- **高负载与重心视觉动效**：
  - 任一肢体疲劳/受力 `strain >= 0.65` 时，底部对应控制按钮触发**红橙警示变色与脉冲呼吸**。
  - 拖拽重心时，角色躯干产生**动态倾斜、体积守恒微缩放**，大幅拖拽时触发**边缘动感模糊拖影**强化物理重量感。
  - 角色背面投影会根据**离壁距离（`wallHug`）与光照角度**实时偏移、缩放与虚化，增强 2.5D 立体纵深。

### 5.4 PC 端键盘快捷键一览
| 按键 | 功能 | 备注 |
| :--- | :--- | :--- |
| `1 / Q`、`2 / E`、`3 / A`、`4 / D` | 选中左手 / 右手 / 左脚 / 右脚 | 坠落与跃抓中自动屏蔽；自动忽略 `Ctrl/Cmd/Alt` 组合键 |
| `Backspace / Delete` | 独立松开当前选中的肢体 | 遵循两点支撑保护规则 |
| `W / S` 或 `↑ / ↓` | 上移 / 下移重心（`X` 或 `↓` 归零回中） | 方向键已阻止页面滚动 |
| `Z / C` 或 `← / →` | 重心偏左 / 偏右（应对侧拉点） | — |
| `F` 或 鼠标右键 | 打入岩钉 | 徒手模式不可用 |
| `V / G` | 涂抹镁粉 | 徒手模式不可用 |
| `R` | 松手甩臂回耐 | 需双手抓稳且至少踩住一只脚 |
| `Space` | 切换路书读线模式（`Tier >= 3`） | 读线中支持 `W/S/↑/↓` 移镜头、`Z/Backspace` 撤回标点、`Enter/Esc` 退出 |
| `Esc / Tab` | 取消当前选中的肢体/重心锁 | 开场静谧过场中可跳过 |

---

## 六、视觉渲染管线与第三方美术资源合并实操指南

### 6.1 Canvas 2D 渲染分层顺序（`src/game/renderer.ts`）
每帧严格按以下 Z 轴顺序绘制（从远到近）：
1. **天空与远景视差层**：天空渐变、三层远山剪影（`distantPeaks`）、卷云/积云（`clouds`）、飞鸟群（`birds`）。
2. **岩壁大场景层（`scenePresentation.ts`）**：
   - 若存在对应地貌/单关美术贴图，绘制无缝拼接的 `startLedge`（底营起攀台）+ `climbingWall`（主壁循环段）+ `wallDetailOverlay`（可选肌理）+ `summitNear`（顶峰近景）。
   - 若未提供贴图，自动回退至程序多边形岩面与裂缝绘制。
3. **世界地标与环境细节层**：峭壁草木、露营台营帐与旗帜、顶峰玛尼堆与峰顶旗、单关世界空间环境动效。
4. **语义岩点与状态叠层（`holdSprites.ts`）**：
   - 逐点查找 `holds[packId]`（或 `routeOverrides[routeId].holds`）对应的 10 类基础岩点或 4 类特殊点 PNG；
   - 自动叠加镁粉印（`chalk`）、水渍（`wet`）、脆岩 1–3 阶裂纹（`crack1..3`）；
   - 缺图时无缝回退至程序矢量雕塑岩点。
5. **交互锚点与路书层**：已打入岩钉/生锈岩钉、Climbot、遗落补给包、路书连线/序号徽标、上次试攀轨迹与坠落热点环。
6. **攀岩者与保护绳层（`characterRenderer.ts`）**：
   - 先绘制**2.5D 动态离壁投影**；
   - 再按前后遮挡关系绘制主绳、四肢骨骼段（上臂/前臂/大腿/小腿）、关节圆帽、骨盆、躯干、背包与外挂装备、粉袋、围巾、头部神态及手脚姿态；
   - **每一个身体槽位独立判空**：有图则贴图，无图则回退对应部件程序绘制，可分批合入测试！
7. **控制手柄与拖拽提示层**：四肢圆环手柄、重合扇出连线、避让后的腰部重心环、跃抓蓄力环。
8. **前景气象、粒子与过场覆层**：雨线/雪片/风纹/雾罩、气象锋面扫屏、镁粉/岩尘/火星粒子、单关屏幕空间氛围粒子、登顶时平滑渐显的 `wideEnding` 广角完攀绘景。

### 6.2 唯一资产入口：`AssetRegistry` 与 `ArtAssetManifest`
项目中**所有渲染器与 UI 组件都只从 `AssetRegistry` 读取资源路径，不存在硬编码路径**。第三方合并美术资源时，**只需维护资产清单并注册进 `AssetRegistry`**，完全无需修改玩法与物理代码！

核心模块位于 `src/visual/AssetRegistry.ts`，完整 `ArtAssetManifest` 包含 **9 大槽位模块**：
1. `character.previews`：角色设定页背面全身立绘（`alpine-orange` / `glacier-cyan` × `male` / `female`，共 4 张）
2. `character.skins` & `character.genderSkinOverrides`：局内人物骨骼与状态/装备贴图（`LeftUpperArm`, `LeftForearm`, `Torso`, `Pelvis`, `Head`, `Backpack`, `HandGrip` 等 28 个语义键；右侧若未单独出图可自动镜像复用左侧）
3. `badges[routeId]`：11 枚线路仪式感徽章 PNG（`512×512`）
4. `walls[packId]`：4 套公共地貌回退大场景（`snow-ridge-granite` / `frost-crown-ice` / `ridge-alpine` / `slate-cliff`，每套含 `startLedge / climbingWall / wallDetailOverlay / summitNear / wideEnding`）
5. `holds[packId]`：4 套公共 10 类语义岩点（`jug/crimp/pinch/horn/sloper/undercling/ledge/sidepull/pocket/crack`）+ 5 张状态叠层（`overlays`: `chalk/wet/crack1/crack2/crack3`）+ 4 张特殊点（`special`: `spring/swing/tremor/decoy`）
6. `routeOverrides[routeId]`：**单关独立覆写**（支持 11 关逐关替换专属 `walls`、`holds`、`vfx`、`atmosphere`；缺省字段自动继承该关对应的公共地貌包，且单关专属岩点/墙面会自动关闭二次程序染色以保证原画色准！）
7. `worldProps`：8 件世界道具（`pitonFresh`, `pitonRusty`, `climbot`, `bivouacCamp`, `bivouacFlag`, `summitCairn`, `summitFlag`, `cliffFlora`）
8. `ui`：主标题 Logo（`titleLogo`，《野外攀岩模拟器》）、羊皮纸底纹（`parchmentTexture`）、角色舞台背景（`characterStageBackdrop`）、今日神山横幅/徽记、4 枚配装图标（`loadoutIcons`）、HUD 战术图标（`hudIcons`）、6 枚评级火漆印章（`ratingStamps`: `SSS/S+/S/A/B/C`）
9. `vfx`：25 张气象、交互粒子与 11 关环境动效贴图（`chalkPuff`, `sparkPiton`, `snowFlake`, `rainStreak`, `ambientBird` 等）

### 6.3 第三方合入标准操作步骤（推荐做法）
1. **资源存放位置**：将验收通过的 PNG/WebP/JPG 放入 `src/assets/art/`（按模块分文件夹，如 `walls/`, `holds/`, `character/`, `badges/`, `props/`, `ui/`, `vfx/`）。
2. **必须使用静态 ES `import` 导入**：不要写 `/assets/xxx.png` 裸字符串，确保 Vite 打包自动生成带 hash 的资源路径，避免部署后 404。
3. **集中注册覆写清单**：新建一个清单文件（例如 `src/visual/customArtManifest.ts`），在应用入口 `src/main.tsx`（或 `AssetRegistry.ts` 初始化处）调用 `AssetRegistry.patchManifest(...)`：

```ts
import { AssetRegistry } from './visual/AssetRegistry';
import titleLogoPng from './assets/art/ui/title-logo.png';
import kidsWallPng from './assets/art/routes/kids/climbing-wall.png';
import orangeTorsoPng from './assets/art/character/alpine-orange/torso.png';

AssetRegistry.patchManifest({
  ui: {
    titleLogo: titleLogoPng,
  },
  character: {
    skins: {
      'alpine-orange': {
        Torso: orangeTorsoPng,
      },
    },
  },
  routeOverrides: {
    kids: {
      walls: {
        climbingWall: kidsWallPng,
      },
    },
  },
});
```

### 6.4 美术合入关键避坑红线
- **人物骨骼部件朝向与留白**：
  - 骨骼段（上臂/前臂/大腿/小腿）需沿标准骨骼轴向居中绘制，四周保留足够透明留白（防止重心拖拽缩放、边缘模糊或旋转裁切），不要在贴图内烘焙固定方向投影（2.5D 动态投影已由引擎实时计算）。
  - 详见 `src/visual/characterArtAssets.ts` 中的 `DEFAULT_BONE_SLOT_SPECS` 与 `DEFAULT_ANCHOR_SLOT_SPECS` 默认锚点比例。
- **岩点分辨率与透明边距**：所有岩点统一采用透明 PNG-32，主体居中、四角留 10%–15% 安全边距，确保抓握点与岩壁背景自然融合且不裁切边缘高光。
- **包体体积控制**：如后续计划迁移至微信/抖音小游戏，建议大图（`climbingWall` / `wideEnding` 等）优先压制为 WebP 或高压缩率 JPG/PNG（单张建议 `< 300KB`），并按关卡懒加载。

---

## 七、音频、触觉与本地存档说明

- **音频引擎（`src/game/audio.ts`）**：纯 Web Audio API 实时合成，包含风声/雨雪/岩壁回响、材质区分抓握音、脆岩 1–3 阶裂响、颤动低频共振、岩钉双锤击、镁粉拍粉、男女声喘息/急促呼吸、低耐力心跳、连攀五声音阶钟鸣及登顶和弦；切后台（`visibilitychange`）自动挂起音频上下文防漏音。
- **触觉反馈**：基于 `navigator.vibrate` 封装多档节拍预设（抓握、打钉、擦粉、打滑、坠落、蓄力就绪、控制按钮微振、登顶庆祝）。
- **本地存档键名（`src/App.tsx`，切勿更改以免清空已有玩家进度）**：
  - `cairn_unlocked_badges_v1`（已解锁徽章）
  - `cairn_route_styles_v1`（各路线最佳完攀风格）
  - `cairn_free_solo_routes_v1`（徒手完攀线路记录）
  - `cairn_daily_completed_v1`（每日挑战完成日期）
  - `cairn_selected_skin_v1` / `cairn_climber_name_v1` / `cairn_climber_gender_v1`（角色外观与昵称）
  - `cairn_route_roadbooks_v1`（各路线保存的路书序列、多版本存档、上次试攀复盘与坠落热点）

---

## 八、第三方美术资源合入验收清单（Checklist）

每次合入新批次美术资源后，请依次完成以下验证：

1. **构建与类型零报错**：运行 `npm run lint` 与 `npm run build` 均 0 Error 通过。
2. **无 404 与破图**：打开浏览器 DevTools Network 面板，确认全部图片资源返回 `200`，且无回退异常。
3. **主菜单 4 Tab 巡检**：检查主标题 Logo（《野外攀岩模拟器》）、11 条路线切换背景同步、装备图标、角色设定页 2 皮肤 × 2 性别背面立绘、11 枚成就徽章展示。
4. **单关覆写色准校验**：分别进入 `kids`（花岗岩）、`beginner-plus`（山脊）、`intermediate-plus`（砂岩/板岩）、`master-1`（冰雪北壁），确认单关岩壁与岩点贴图无偏色、拼接无明显接缝。
5. **中高级纯美术读线验证**：进入 `Tier >= 3` 关卡（关闭辅助色圈），确认 9 类岩点（尤其脆岩/冰面/颤动/反扣/侧拉）仅凭贴图造型即可清晰辨认。
6. **角色 IK 骨骼与形变校验**：在局内大角度拉伸四肢、拖动重心、执行跃抓与坠落，确认骨骼贴图关节无脱节、2.5D 投影随离壁距离与光照自然偏移、重心大幅拖拽无裁边。
7. **HUD 与结算视觉校验**：验证低耐力、高受力按钮红闪脉冲、单脚支撑附近踏点呼吸灯、路书模式切换及登顶三幕光学拉远与评级印章展示。
8. **移动端真机触屏测试**：在手机竖屏（含高刷屏与小屏机型）验证拖拽肢体无明显延迟、重合肢体优先控制悬空肢体、触屏跃抓蓄力稳定触发。
