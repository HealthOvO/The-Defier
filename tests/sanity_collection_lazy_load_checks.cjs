const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '..');

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    }
  };
}

function createGame(events = []) {
  return {
    currentScreen: 'main-menu',
    currentBattleNode: null,
    collectionHubState: null,
    collectionUnlockHistory: null,
    bossMemoryRecords: null,
    runPathRecords: null,
    runPathBossSamples: null,
    player: {
      realm: 1,
      characterId: 'linFeng',
      getState() {
        return { realm: this.realm, characterId: this.characterId };
      }
    },
    map: {
      nodes: [],
      currentNodeIndex: 0,
      completedNodes: []
    },
    showCollection() {
      events.push('base:show');
      this.currentScreen = 'collection';
      events.push('base:render');
      return 'base-visible';
    },
    showScreen(screen) {
      events.push(`screen:${screen}`);
      this.currentScreen = screen;
    },
    startBattle(enemies, node) {
      events.push('runtime:battle');
      this.currentBattleNode = node;
      return { enemies, node };
    },
    onBattleWon() {
      return 'battle-won';
    },
    onBattleLost() {
      return 'battle-lost';
    },
    async handleBossDefeated() {
      return 'boss-defeated';
    },
    onRealmComplete() {
      return 'realm-complete';
    },
    getChapterProfileForRealm(realm) {
      return { id: `chapter_${realm}`, name: `第 ${realm} 重` };
    },
    saveGame() {
      events.push('runtime:save');
      return true;
    }
  };
}

function createViewModule(events, behavior = {}) {
  return {
    createCollectionHubView() {
      events.push('view:create');
      return {
        initCollection() {
          if (behavior.renderFailures > 0) {
            behavior.renderFailures -= 1;
            throw new Error('synthetic collection render failure');
          }
          events.push('view:render');
          return true;
        }
      };
    }
  };
}

async function flushAsyncWork() {
  await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));
}

(async function run() {
  global.localStorage = createStorage();
  global.document = {
    addEventListener() {},
    removeEventListener() {},
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
    body: null
  };
  global.window = {
    addEventListener() {},
    removeEventListener() {}
  };
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  try {
    const moduleUrl = pathToFileURL(path.join(root, 'js/core/collection_hub.js')).href;
    const { attachCollectionHubController } = await import(moduleUrl);

    const successEvents = [];
    const successGame = createGame(successEvents);
    let successLoaderCalls = 0;
    let resolveViewModule;
    const viewModuleGate = new Promise(resolve => {
      resolveViewModule = resolve;
    });
    attachCollectionHubController(successGame, {
      viewLoader: () => {
        successLoaderCalls += 1;
        successEvents.push('loader:start');
        return viewModuleGate;
      }
    });

    assert.equal(successGame.initializeCollectionHubRuntime(), successGame.collectionHub, 'startup should initialize the eager collection runtime');
    assert.equal(successGame.initCollection(), false, 'off-screen collection init should not load the view');
    assert.equal(successLoaderCalls, 0, 'startup collection init must not import the view');
    assert.equal(successGame.recordCollectionUnlock('law', {
      id: 'law_before_open',
      name: '未开图鉴记录'
    }), true, 'unlock recording should work before the view opens');
    assert.equal(successGame.getCollectionUnlockHistory(1)[0].itemId, 'law_before_open');
    const eagerBattle = successGame.startBattle([{
      id: 'enemy_before_open',
      name: '试炼敌影',
      realm: 1
    }], {
      id: 'node_before_open'
    });
    assert.equal(eagerBattle.node.id, 'node_before_open', 'battle lifecycle should remain available before view load');
    assert.equal(successLoaderCalls, 0, 'eager recording and battle hooks must not load the view');

    assert.equal(successGame.showCollection('bosses'), 'base-visible', 'showCollection should retain its synchronous facade');
    successGame.showCollection('spirits');
    assert.deepEqual(successEvents.slice(-4), ['base:show', 'base:render', 'base:show', 'base:render'], 'base collection DOM should render synchronously before import work');
    assert.equal(successLoaderCalls, 0, 'view import should start after the synchronous screen path');
    const sharedLoadPromise = successGame.collectionHubViewLoadPromise;
    assert.ok(sharedLoadPromise instanceof Promise, 'first open should expose the in-flight load promise');
    await Promise.resolve();
    assert.equal(successLoaderCalls, 1, 'repeated opens should share one module import');
    assert.equal(successGame.collectionHub.viewLoadPromise, sharedLoadPromise, 'controller should retain the shared in-flight promise');

    resolveViewModule(createViewModule(successEvents));
    await sharedLoadPromise;
    await flushAsyncWork();
    assert.equal(successEvents.filter(event => event === 'view:create').length, 1, 'the lazy view should initialize once');
    assert.equal(successEvents.filter(event => event === 'view:render').length, 2, 'each queued open should eventually render its requested state');
    assert.ok(successEvents.indexOf('base:render') < successEvents.indexOf('loader:start'), 'base DOM must be visible before lazy import starts');
    assert.ok(successEvents.indexOf('loader:start') < successEvents.indexOf('view:render'), 'enhanced render should run after module load');
    assert.equal(successGame.collectionHubState.section, 'spirits', 'the latest synchronous section intent should win after loading');
    successGame.showCollection('bosses');
    assert.equal(successLoaderCalls, 1, 'later opens should reuse the loaded view without importing again');
    assert.equal(successEvents.filter(event => event === 'view:create').length, 1, 'later opens should not recreate the loaded view');
    assert.equal(successEvents.filter(event => event === 'view:render').length, 3, 'later opens should render synchronously through the loaded view');

    const retryEvents = [];
    const retryGame = createGame(retryEvents);
    let retryLoaderCalls = 0;
    attachCollectionHubController(retryGame, {
      viewLoader: () => {
        retryLoaderCalls += 1;
        retryEvents.push(`loader:${retryLoaderCalls}`);
        if (retryLoaderCalls === 1) return Promise.reject(new Error('synthetic collection view failure'));
        return Promise.resolve(createViewModule(retryEvents));
      }
    });

    retryGame.showCollection('sanctum');
    await flushAsyncWork();
    assert.equal(retryLoaderCalls, 1, 'the first failed open should attempt one import');
    assert.equal(retryGame.collectionHub.viewLoadPromise, null, 'a failed import should clear the controller promise for retry');
    assert.equal(retryGame.collectionHubViewLoadPromise, null, 'a failed import should clear the game promise for retry');
    assert.match(String(retryGame.collectionHubViewLastError?.message || ''), /synthetic collection view failure/);
    assert.deepEqual(retryEvents.slice(0, 3), ['base:show', 'base:render', 'loader:1'], 'failed loading should leave the synchronous base collection visible');

    assert.equal(retryGame.recordCollectionUnlock('boss', {
      id: 'boss_after_failure',
      name: '失败隔离记录'
    }), true, 'view failure must not block unlock recording');
    assert.equal(retryGame.saveGame(), true, 'view failure must not block saving');
    const battleAfterFailure = retryGame.startBattle([{
      id: 'enemy_after_failure',
      name: '隔离敌影',
      realm: 2
    }], {
      id: 'node_after_failure'
    });
    assert.equal(battleAfterFailure.node.id, 'node_after_failure', 'view failure must not block battle startup');
    assert.equal(retryLoaderCalls, 1, 'runtime operations must not retry the view implicitly');

    retryGame.showCollection('bosses');
    const retryLoadPromise = retryGame.collectionHubViewLoadPromise;
    await retryLoadPromise;
    await flushAsyncWork();
    assert.equal(retryLoaderCalls, 2, 'a later collection open should retry after failure');
    assert.equal(retryEvents.filter(event => event === 'view:create').length, 1, 'successful retry should create the view once');
    assert.equal(retryEvents.filter(event => event === 'view:render').length, 1, 'successful retry should eventually render');
    assert.equal(retryGame.collectionHubViewLastError, null, 'successful retry should clear the previous load error');

    const renderRetryEvents = [];
    const renderRetryGame = createGame(renderRetryEvents);
    const renderBehavior = { renderFailures: 1 };
    let renderRetryLoaderCalls = 0;
    attachCollectionHubController(renderRetryGame, {
      viewLoader: () => {
        renderRetryLoaderCalls += 1;
        return Promise.resolve(createViewModule(renderRetryEvents, renderBehavior));
      }
    });
    renderRetryGame.showCollection('laws');
    await flushAsyncWork();
    assert.match(String(renderRetryGame.collectionHubViewLastError?.message || ''), /synthetic collection render failure/);
    renderRetryGame.showCollection('laws');
    assert.equal(renderRetryLoaderCalls, 1, 'a render retry should reuse the successfully imported module');
    assert.equal(renderRetryEvents.filter(event => event === 'view:render').length, 1, 'a later open should retry a failed render');
    assert.equal(renderRetryGame.collectionHubViewLastError, null, 'a successful render retry should clear stale error state');

    const gameSource = fs.readFileSync(path.join(root, 'js/game.js'), 'utf8');
    const runtimeInitIndex = gameSource.indexOf('this.initializeCollectionHubRuntime();');
    const loadGameIndex = gameSource.indexOf('this.loadGame()', runtimeInitIndex);
    assert.ok(runtimeInitIndex >= 0 && loadGameIndex > runtimeInitIndex, 'Game.init should boot collection runtime before save restoration');

    await flushAsyncWork();
    assert.equal(unhandled.length, 0, 'fire-and-forget collection opens must not leak unhandled rejections');
    console.log('Collection lazy-load sanity checks passed.');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    console.warn = originalWarn;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
