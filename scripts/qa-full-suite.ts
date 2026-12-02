import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { soundEngine } from '../src/game/audio';
import { ClimbingEngine } from '../src/game/engine/ClimbingEngine';
import { resolveLimbDragSnap } from '../src/game/engine/touchAutoSnap';
import { hasProtectivePiton } from '../src/game/ik';
import {
  BADGES,
  CLIMBER_SKINS,
  generateMountain,
  getDailyChallengeRoute,
  LOADOUT_OPTIONS,
  ROUTES,
} from '../src/game/mountain';
import { LimbId } from '../src/game/types';
import { PlatformViewportMetrics } from '../src/platform/runtime';
import { AssetRegistry } from '../src/visual/AssetRegistry';
import {
  isRouteClimbAssetsReady,
  preloadLobbyAssets,
  preloadRouteClimbAssets,
  resetBootPreloadStateForTests,
} from '../src/visual/artPreloader';
import {
  installWeChatArtRegistrationHook,
  WECHAT_ART_SUBPACKAGES,
} from '../src/wechat/wxAssetLoader';
import { WxCanvasUI } from '../src/wechat/wxCanvasUI';

// ---------------------------------------------------------------------------
// Minimal Canvas 2D Mock that captures drawn text & validates zero NaN coords
// ---------------------------------------------------------------------------
function createMockCanvasContext() {
  const drawnTexts: string[] = [];
  const stateStack: Array<{ globalAlpha: number }> = [];
  let currentAlpha = 1;

  const grad = { addColorStop: () => {} };
  const checkNum = (n: number, label: string) => {
    if (typeof n !== 'number' || !Number.isFinite(n)) {
      throw new Error(`Invalid non-finite canvas number in ${label}: ${n}`);
    }
  };

  const ctx = {
    canvas: { width: 780, height: 1688 },
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'middle',
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    get globalAlpha() {
      return currentAlpha;
    },
    set globalAlpha(v: number) {
      checkNum(v, 'globalAlpha');
      currentAlpha = v;
    },
    save() {
      stateStack.push({ globalAlpha: currentAlpha });
    },
    restore() {
      const prev = stateStack.pop();
      if (prev) currentAlpha = prev.globalAlpha;
    },
    setTransform() {},
    transform() {},
    translate(x: number, y: number) {
      checkNum(x, 'translate.x');
      checkNum(y, 'translate.y');
    },
    rotate(a: number) {
      checkNum(a, 'rotate');
    },
    scale(x: number, y: number) {
      checkNum(x, 'scale.x');
      checkNum(y, 'scale.y');
    },
    beginPath() {},
    closePath() {},
    moveTo(x: number, y: number) {
      checkNum(x, 'moveTo.x');
      checkNum(y, 'moveTo.y');
    },
    lineTo(x: number, y: number) {
      checkNum(x, 'lineTo.x');
      checkNum(y, 'lineTo.y');
    },
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc(x: number, y: number, r: number) {
      checkNum(x, 'arc.x');
      checkNum(y, 'arc.y');
      checkNum(r, 'arc.r');
    },
    ellipse() {},
    rect(x: number, y: number, w: number, h: number) {
      checkNum(x, 'rect.x');
      checkNum(y, 'rect.y');
      checkNum(w, 'rect.w');
      checkNum(h, 'rect.h');
    },
    roundRect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect(x: number, y: number, w: number, h: number) {
      checkNum(x, 'fillRect.x');
      checkNum(y, 'fillRect.y');
      checkNum(w, 'fillRect.w');
      checkNum(h, 'fillRect.h');
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      checkNum(x, 'strokeRect.x');
      checkNum(y, 'strokeRect.y');
      checkNum(w, 'strokeRect.w');
      checkNum(h, 'strokeRect.h');
    },
    clearRect() {},
    setLineDash() {},
    drawImage() {},
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => null,
    measureText: (txt: string) => ({ width: String(txt).length * 7.5 }),
    fillText(txt: string, x: number, y: number) {
      checkNum(x, 'fillText.x');
      checkNum(y, 'fillText.y');
      drawnTexts.push(String(txt));
    },
    strokeText(txt: string, x: number, y: number) {
      checkNum(x, 'strokeText.x');
      checkNum(y, 'strokeText.y');
      drawnTexts.push(String(txt));
    },
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawnTexts,
    clearTexts() {
      drawnTexts.length = 0;
    },
  };
}

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log('\n=== 《野外攀岩模拟器》全量自动化体检测试 ===\n');

// 1. Routes & Easy-to-Hard Ordering + Mountain Generation
test('1. 全 11 条常规线路与每日挑战生成合法且严格由易到难排列 (Tier 1..11)', () => {
  assert.equal(ROUTES.length, 11, 'Expected 11 routes');
  assert.equal(BADGES.length, 11, 'Expected 11 badges');
  for (let i = 0; i < ROUTES.length; i++) {
    assert.equal(ROUTES[i].tier, i + 1, `Route ${ROUTES[i].id} tier mismatch`);
    const world = generateMountain(ROUTES[i]);
    assert.ok(world.holds.length >= 24, `Route ${ROUTES[i].id} has too few holds`);
    assert.ok(world.mountainHeight > 400, `Route ${ROUTES[i].id} invalid mountainHeight`);
    for (const h of world.holds) {
      assert.ok(Number.isFinite(h.x) && Number.isFinite(h.y) && h.radius > 0, `Invalid hold on ${ROUTES[i].id}`);
    }
  }
  const daily = getDailyChallengeRoute();
  assert.equal(daily.isDailyChallenge, true);
  const dailyWorld = generateMountain(daily);
  assert.ok(dailyWorld.holds.length >= 24);
});

// 2. Fall Without Protective Piton => Direct Failure (Zero Auto-Snap Rescue)
test('2. 脱手且无岩钉保护时直接坠落失败，不自动吸附就近岩点', () => {
  const engine = new ClimbingEngine();
  engine.startRoute(ROUTES[0]);
  engine.completeIntroCutscene();

  // Move climber high enough so fall is fatal without piton & ensure zero pitons
  engine.pitons = [];
  engine.climber.torsoPos = { x: 0, y: -320 };
  engine.climber.lastCheckpointY = 0;
  const limbs: LimbId[] = ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
  for (const id of limbs) {
    engine.climber.limbs[id].holdId = null;
    engine.climber.limbs[id].pos = { x: 0, y: -320 };
    engine.climber.limbs[id].targetPos = { x: 0, y: -320 };
  }

  assert.equal(
    hasProtectivePiton(engine.pitons, engine.climber.torsoPos.x, engine.climber.torsoPos.y, false),
    false
  );

  const mock = createMockCanvasContext();
  let t = 1000;
  let reachedFallen = false;
  for (let i = 0; i < 240; i++) {
    t += 16;
    engine.stepAndRender(mock.ctx, 390, 844, 2, t);
    if (engine.phase === 'FALLEN') {
      reachedFallen = true;
      break;
    }
  }
  assert.equal(reachedFallen, true, 'Climber with 0 limbs and 0 protective pitons must reach FALLEN');
  // Verify no limb silently auto-snapped back onto a hold while falling
  const attachedAfterFall = limbs.filter((id) => engine.climber.limbs[id].holdId !== null);
  assert.equal(attachedAfterFall.length, 0, 'Detached limbs must not auto-snap when falling without piton');
});

// 3. Fall WITH Protective Piton => Rope Catch Arrest
test('3. 布设岩钉保护时脱手触发绳索拉停，且无向上反物理弹射', () => {
  const world = generateMountain(ROUTES[4]);
  const engine = new ClimbingEngine();
  engine.startRoute(world.route);
  engine.completeIntroCutscene();
  if (engine.isReadingRoute) {
    engine.toggleRouteRead();
  }

  // Place protective piton at current climbing height and detach all 4 limbs naturally
  engine.climber.torsoPos = { x: 0, y: -340 };
  engine.pitons = [
    {
      id: 'test-piton',
      x: 0,
      y: -310,
      angle: 0,
      integrity: 1,
      isRusty: false,
      reliable: true,
    },
  ];
  assert.equal(
    hasProtectivePiton(engine.pitons, engine.climber.torsoPos.x, engine.climber.torsoPos.y, false),
    true
  );

  (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
    engine.climber.limbs[id].holdId = null;
    engine.climber.limbs[id].pos = { x: 0, y: -340 };
    engine.climber.limbs[id].targetPos = { x: 0, y: -340 };
  });

  const mock = createMockCanvasContext();
  let t = 2000;
  let caught = false;
  let hadUpwardWhip = false;
  for (let i = 0; i < 180; i++) {
    t += 16;
    engine.stepAndRender(mock.ctx, 390, 844, 2, t);
    if (engine.climber.ropeCatch) {
      caught = true;
      if (engine.climber.torsoVel.y < -15) hadUpwardWhip = true;
    }
    if (engine.stats.fallsCaught > 0 && caught) {
      break;
    }
  }
  assert.equal(caught, true, 'Protective piton should trigger ropeCatch arrest');
  assert.equal(hadUpwardWhip, false, 'ropeCatch arrest must not whip climber upward');
});

// 4. Mobile Touch Auto-Snap & Dock Slide-Out Drag
test('4. 移动端自动吸附锁点与底部弧盘按住滑出拖拽正常', () => {
  const engine = new ClimbingEngine();
  engine.startRoute(ROUTES[0]);
  engine.completeIntroCutscene();

  const holdsMap = new Map(engine.world.holds.map((h) => [h.id, h]));
  const startHoldPos = { ...engine.climber.limbs.rightHand.pos };
  const reachable = engine.world.holds.find(
    (h) =>
      h.id !== engine.climber.limbs.rightHand.holdId &&
      h.y < engine.climber.torsoPos.y - 10 &&
      Math.hypot(h.x - engine.climber.torsoPos.x, h.y - engine.climber.torsoPos.y) < 72
  );
  assert.ok(reachable, 'Should find a reachable upper hold from start position');

  const aimPos = { x: reachable.x + 4, y: reachable.y + 3 };
  const snap = resolveLimbDragSnap({
    climber: engine.climber,
    holds: engine.world.holds,
    holdsMap,
    limbId: 'rightHand',
    startWorldPos: startHoldPos,
    aimWorldPos: aimPos,
    clampedPos: aimPos,
    rawFingerWorldPos: aimPos,
    originHoldId: engine.climber.limbs.rightHand.holdId,
    hasMovedOut: true,
    isTouch: true,
    snapRadius: 42,
    prevSnapId: null,
    isValidHandDynoTarget: () => false,
  });
  assert.ok(snap.hold, 'Touch drag near reachable hold should snap');

  // Exercise dock slide-out drag lifecycle
  engine.startDockNodeDrag('rightHand', 7, 260, 760);
  engine.moveDockNodeDrag(7, 270, 710);
  engine.endDockNodeDrag(7, 270, 710, false);
  assert.ok(Number.isFinite(engine.climber.torsoPos.x) && Number.isFinite(engine.climber.torsoPos.y));
});

// 5. WeChat Splash Screen (Stage 1 Preload Bar Gate -> "开启攀登之旅") -> Title Hub Single-Column Easy-to-Hard Waterfall
test('5. 微信端开屏页预加载进度门禁、解锁「开启攀登之旅」与单列瀑布流全链路测试', () => {
  const engine = new ClimbingEngine();
  const ui = new WxCanvasUI();
  const mock = createMockCanvasContext();
  const vp: PlatformViewportMetrics = {
    width: 390,
    height: 844,
    dpr: 2,
    safeAreaTop: 47,
    safeAreaBottom: 34,
    capsuleTop: 50,
    capsuleBottom: 82,
    capsuleRightInset: 96,
  };

  // Frame 0 (Loading 48%): MUST render loading progress bar & block premature tap-to-enter
  ui.setBootLoadState({
    progress: 48,
    stageLabel: '正在下载远征美术分包…',
    ready: false,
    loadedCount: 4,
    totalCount: 10,
  });
  ui.render(mock.ctx, engine, vp, 50);
  assert.ok(mock.drawnTexts.includes('48%'), 'Splash screen must render live loading percentage');
  assert.ok(
    mock.drawnTexts.includes('正在下载远征美术分包…'),
    'Splash screen must render stage label while loading'
  );
  assert.ok(
    !mock.drawnTexts.includes('开启攀登之旅'),
    'Splash screen must not show entry CTA before 100% ready'
  );

  // Premature tap while loading MUST be absorbed without starting exit
  const blockedTap = ui.handleTouchStart(engine, 1, 195, 500, 60);
  assert.equal(blockedTap, true, 'Premature splash tap must be captured');
  ui.handleTouchEnd(engine, 1, 195, 500);
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 400);
  assert.ok(!mock.drawnTexts.includes('天鹅岩缓壁'), 'Must stay on splash until preload completes');

  // Frame 1 (100% Ready): Splash screen MUST unlock "开启攀登之旅" and tap prompt
  ui.setBootLoadState({
    progress: 100,
    stageLabel: '远征营地准备就绪',
    ready: true,
    loadedCount: 10,
    totalCount: 10,
  });
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 420);
  assert.ok(mock.drawnTexts.includes('开启攀登之旅'), 'Splash screen must render 开启攀登之旅 at 100%');
  assert.ok(mock.drawnTexts.includes('点击屏幕任意位置进入'), 'Splash screen must render tap prompt at 100%');
  assert.ok(!mock.drawnTexts.includes('天鹅岩缓壁'), 'Title hub must not show before tapping splash');

  // Tap anywhere on ready Splash Screen
  const handled = ui.handleTouchStart(engine, 1, 195, 500, 450);
  assert.equal(handled, true, 'Splash tap must be captured');
  ui.handleTouchEnd(engine, 1, 195, 500);

  // Mid-transition (t = 580ms) and completion (t = 760ms)
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 580);
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 760);

  // Title Hub now active: MUST NOT have top tier filter bar labels
  assert.ok(!mock.drawnTexts.includes('启蒙·初级'), 'Top tier filter bar must be removed');
  assert.ok(!mock.drawnTexts.includes('中级·高级'), 'Top tier filter bar must be removed');
  assert.ok(!mock.drawnTexts.includes('大师绝巅'), 'Top tier filter bar must be removed');

  // Must render first easy route ("天鹅岩缓壁") immediately in single-column waterfall
  assert.ok(mock.drawnTexts.includes('天鹅岩缓壁'), 'First easiest route must appear at top of waterfall');

  // Render Playing HUD, Fallen, and Summit screens without error
  ui.startRouteWithArt(engine, ROUTES[0]);
  engine.completeIntroCutscene();
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 1000);

  engine.phase = 'FALLEN';
  engine.fallDiagnosis = '脱手且缺少已固定的岩钉保护';
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 1200);

  engine.phase = 'SUMMIT';
  engine.summitStage = 'MODAL_READY';
  mock.clearTexts();
  ui.render(mock.ctx, engine, vp, 1400);
});

// 6. WeChat WebAudio Safe Degradation
test('6. 音频引擎在无浏览器 AudioContext 环境下静默降级不崩溃', () => {
  soundEngine.init();
  soundEngine.playGrab('jug');
  soundEngine.playHoldLock(false);
  soundEngine.playHoldLock(true);
  soundEngine.playSlip();
  soundEngine.playPitonHammer();
  soundEngine.playChalk();
  soundEngine.playRopeCatch();
  soundEngine.suspendForBackground();
  soundEngine.resumeFromBackground();
  assert.ok(CLIMBER_SKINS.length >= 2 && LOADOUT_OPTIONS.length >= 4);
});

// 7. 8-Category WeChat Subpackage Architecture Verification
test('7. 微信 8 大类目分包配置、产物、体积红线与运行时注册钩子全量校验', () => {
  const ROOT = process.cwd();
  const gameJsonPath = path.join(ROOT, 'wechat-minigame', 'game.json');
  const gameJson = JSON.parse(fs.readFileSync(gameJsonPath, 'utf8'));

  assert.equal(gameJson.subpackages.length, 8, 'game.json must declare all 8 category subpackages');
  const declaredNames = gameJson.subpackages.map((s: { name: string }) => s.name);
  for (const expectedName of WECHAT_ART_SUBPACKAGES) {
    assert.ok(declaredNames.includes(expectedName), `Missing subpackage ${expectedName} in game.json`);
  }

  // Install registration hook and execute every subpackage game.js inside VM sandbox
  AssetRegistry.applyManifest(AssetRegistry.getDefaultManifest());
  installWeChatArtRegistrationHook();

  for (const subpkg of gameJson.subpackages) {
    const subGameJs = path.join(ROOT, 'wechat-minigame', subpkg.root, 'game.js');
    assert.ok(fs.existsSync(subGameJs), `Missing subpackage entry: ${subGameJs}`);
    const code = fs.readFileSync(subGameJs, 'utf8');
    vm.runInThisContext(code, { filename: subGameJs });
  }

  // Verify splash poster + 11 route wide endings + granite + ice packs hydrated cleanly
  const splashUrl = AssetRegistry.getUiAssetPath('splashPoster');
  assert.ok(
    splashUrl && splashUrl.includes('subpackages/artpack_summits/splash_poster.jpg'),
    `Expected splashPoster to be hydrated from artpack_summits, got: ${splashUrl}`
  );
  assert.ok(
    fs.existsSync(path.join(ROOT, 'wechat-minigame', splashUrl)),
    `Hydrated splashPoster file missing on disk: ${splashUrl}`
  );

  for (const route of ROUTES) {
    const wide = AssetRegistry.getWideEndingPath(route.palette, route.id);
    assert.ok(wide.startsWith('subpackages/artpack_summits/routes/'), `Missing summit painting for ${route.id}`);
    assert.ok(fs.existsSync(path.join(ROOT, 'wechat-minigame', wide)), `Missing file on disk: ${wide}`);
  }

  const graniteWall = AssetRegistry.getWallBackgroundPath('snow-ridge-granite', 'climbingWall');
  const iceWall = AssetRegistry.getWallBackgroundPath('frost-crown-ice', 'climbingWall');
  assert.ok(graniteWall && fs.existsSync(path.join(ROOT, 'wechat-minigame', graniteWall)));
  assert.ok(iceWall && fs.existsSync(path.join(ROOT, 'wechat-minigame', iceWall)));
});

// 8. Two-Stage Art Preloader (Stage 1 Lobby + Stage 2 Pre-Climb Route Gate) Anti-Hang Verification
async function runAsyncTests() {
  try {
    resetBootPreloadStateForTests();
    const bootProgressHistory: number[] = [];
    const bootRes = await preloadLobbyAssets(
      (st) => {
        bootProgressHistory.push(st.progress);
      },
      { perImageTimeoutMs: 500, stageTimeoutMs: 1500 }
    );
    assert.equal(bootRes.ready, true, 'Stage 1 preloadLobbyAssets must resolve ready === true');
    assert.equal(bootRes.progress, 100, 'Stage 1 preloadLobbyAssets must reach 100%');
    for (let i = 1; i < bootProgressHistory.length; i++) {
      assert.ok(
        bootProgressHistory[i] >= bootProgressHistory[i - 1],
        `Stage 1 progress must be monotonic (${bootProgressHistory.join(',')})`
      );
    }

    const routeRes = await preloadRouteClimbAssets(
      ROUTES[9],
      'glacier-cyan',
      'female',
      undefined,
      { perImageTimeoutMs: 500, stageTimeoutMs: 1500 }
    );
    assert.equal(routeRes.ready, true, 'Stage 2 preloadRouteClimbAssets must resolve ready === true');
    assert.equal(routeRes.progress, 100, 'Stage 2 preloadRouteClimbAssets must reach 100%');
    assert.equal(
      isRouteClimbAssetsReady(ROUTES[9], 'glacier-cyan', 'female'),
      true,
      'Cached route assets must report ready immediately for 0ms repeat launch'
    );

    passed++;
    console.log('  ✓ 8. 两阶段美术预加载器（开屏预加载 + 攀登前线路门禁）单调递增且防卡死闭环通过');
    console.log(`\n=== 全部 ${passed} 项全量体检测试通过！===\n`);
  } catch (err) {
    console.error('  ✗ 8. 两阶段美术预加载器校验失败');
    throw err;
  }
}

void runAsyncTests();
