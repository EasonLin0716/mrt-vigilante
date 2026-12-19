// 乘客模型選擇：預設用 glTF 角色（person-models-gltf.js），?people=legacy 用舊的程序人偶（person-models.js）；glTF 載入失敗或 15 秒內沒載完也自動換回舊人偶。
// export createPeopleView(B, scene, flag) → 與 createPeople 相同的介面 + { ready: Promise<'gltf'|'legacy'>, kind }。
// 回傳的是一個薄外殼：controls 在建立時就拿走 pickPredicate，之後換實作也不用重接。

import { createPeople as createLegacy } from './person-models.js';
import { createPeople as createGltf } from './person-models-gltf.js';

const LOAD_TIMEOUT_MS = 15000;

export function createPeopleView(B, scene, flag = new URLSearchParams(location.search).get('people')) {
  if (flag === 'legacy') { const impl = createLegacy(B, scene); return { ...impl, kind: 'legacy', ready: Promise.resolve('legacy') }; }
  let impl = createGltf(B, scene);
  const view = {
    kind: 'gltf',
    sync: (...a) => impl.sync(...a), hit: id => impl.hit(id), glare: (id, sec) => impl.glare(id, sec),
    pickPredicate: m => impl.pickPredicate(m), rigOf: id => impl.rigOf(id), stats: () => impl.stats(),
  };
  // A stalled request must not leave the start button waiting forever: after LOAD_TIMEOUT_MS fall back as if it had failed.
  // (dispose() marks the glTF side disposed, so containers that still arrive later are dropped there.)
  let timer = 0;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${LOAD_TIMEOUT_MS / 1000} s`)), LOAD_TIMEOUT_MS); });
  impl.ready.catch(() => {}); // a late rejection after the timeout is expected, not an unhandled one
  view.ready = Promise.race([impl.ready, timeout]).then(kind => { clearTimeout(timer); return kind; }, err => {
    clearTimeout(timer);
    console.warn('[people] glTF passengers failed to load, using the built-in figures:', err);
    try { impl.dispose(); } catch { /* best effort */ }
    impl = createLegacy(B, scene); view.kind = 'legacy';
    return 'legacy';
  });
  return view;
}
