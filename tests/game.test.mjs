import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/core/game.js';
import { arrivalTime, departTime, doorSideOf } from '../src/core/schedule.js';
import { SPOTS, DOOR_Z, PLAYER_START } from '../src/core/layout.js';
import { isViolating, isDoorBlocking } from '../src/core/rules.js';
import { occupancyAt } from '../src/core/generator.js';

const stepTo = (g, t) => { if (t > g.state.time) g.step(t - g.state.time); assert.ok(Math.abs(g.state.time - t) < 1e-6); };
const tapAndSlap = (g, id) => { assert.ok(g.tap(id, 1).ok); g.step(0.5); return g.slap(); };
/** 在時刻 t 前後找一位目前在車上、不是違規者的乘客 */
const innocentAt = (g, exclude = new Set()) =>
  g.passengers.find((p) => p.kind !== 'violator' && !exclude.has(p.id) && g.state.time >= p.enterTime && g.state.time + 1 < p.exitTime);

test('整趟模擬：不打任何人跑完 600 s 得 ending normal', () => {
  const g = createGame({ seed: 7 });
  const types = new Set();
  let maxOn = 0;
  while (!g.state.ending) {
    g.step(1 / 30);
    for (const e of g.drainEvents()) types.add(e.type);
    maxOn = Math.max(maxOn, g.state.occupancy);
    for (const p of g.passengers) {
      assert.ok(Math.abs(p.pos.x) <= 1.9 + 1e-9 && Math.abs(p.pos.z) <= 11);
    }
  }
  assert.equal(g.state.ending, 'normal');
  assert.equal(g.state.time, 600);
  assert.ok(maxOn <= 48);
  for (const t of ['depart', 'arrive', 'doorOpen', 'doorClose', 'alightEnd', 'violationStart', 'ending']) assert.ok(types.has(t), t);
  const r = g.results();
  assert.equal(r.ending, 'normal');
  assert.equal(r.caught, 0);
  assert.ok(r.denominator >= 12 && r.denominator <= 16);
  assert.equal(r.title, '冷漠路人');
  g.step(10);
  assert.equal(g.state.time, 600, '結束後不再推進');
});

test('rules 的即時判定與生成器的成立區間一致（200 種子，取每段區間起點、中點、終點 ±ε）；門神被抱怨後到下車都可打', () => {
  const eps = 1e-6;
  for (let seed = 0; seed < 200; seed++) {
    const g = createGame({ seed });
    const vio = g.plan.passengers.filter((p) => p.kind === 'violator');
    // 可打區間＝排程上的成立區間（p.intervals），門神另加「第一句抱怨起到下車」
    const live = (p) => (p.vtype === 'door' && p.grudgeFrom != null ? [...p.intervals, [p.grudgeFrom, p.exitTime]] : p.intervals);
    const times = new Set();
    for (const p of vio) for (const [s, e] of live(p)) for (const t of [s - eps, s, (s + e) / 2, e - eps, e]) times.add(Math.round(t * 1e6) / 1e6);
    const hit = new Set();
    for (const t of times) {
      const ctx = g.contextAt(t);
      let n = 0;
      for (const p of vio) {
        const inIv = live(p).some(([s, e]) => t >= s && t < e);
        const v = isViolating(p, ctx);
        assert.equal(v, inIv, `seed ${seed} #${p.id} ${p.vtype} t=${t}`);
        if (v) hit.add(p.id);
        // 同時違規上限只算排程上的成立區間（門神被抱怨後、門關著的可打期間不算，SPEC §5、§9）
        if (p.vtype === 'door' ? v && isDoorBlocking(p, ctx) : v) n++;
      }
      assert.ok(n <= 3, `seed ${seed} t=${t} 同時 ${n}`);
    }
    assert.equal(hit.size, vio.length, `seed ${seed} 有違規者從未被判定成立`);
  }
});

test('拍肩：距離 > 1.2 失敗、同時只能拍一人、0.5 s 後轉頭、2 s 窗口', () => {
  const g = createGame({ seed: 3 });
  g.step(1);
  const [a, b] = g.passengers;
  assert.equal(g.tap(a.id, 1.21).ok, false);
  assert.equal(g.tap(a.id, 1.2).ok, true);
  assert.equal(g.tap(b.id, 0.5).reason, 'busy');
  assert.equal(g.slap().ok, false, '轉頭前不能打');
  g.step(0.49);
  assert.equal(g.state.tapPhase, 'turning');
  g.step(0.01);
  assert.equal(g.state.tapPhase, 'window');
  assert.ok(a.turned);
  assert.equal(g.state.windowLeft, 2);
  g.step(1.99);
  assert.equal(g.state.tapPhase, 'window');
  g.step(0.01);
  assert.equal(g.state.tapPhase, 'none');
  assert.equal(g.state.whiteTaps, 1);
  assert.ok(g.drainEvents().some((e) => e.type === 'whiteTap'));
});

test('擋門判定：他那側開門後 1.5 s、4.0 s（下車已結束但門未關）打對；還沒被抱怨過時門關上後、另一側開門時打錯', () => {
  const g0 = createGame({ seed: 5 });
  const door = g0.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'door');
  const [s, e] = door.intervals[0];
  const D = s - 0.3;
  assert.equal(e, D + 5, '成立到關門（開門後 5 s）');
  const slapAt = (t) => { const g = createGame({ seed: 5 }); stepTo(g, t - 0.5); const r = tapAndSlap(g, door.id); return { g, r }; };
  {
    const { g, r } = slapAt(D + 1.5);
    assert.equal(g.state.dwellT, 1.5);
    assert.equal(r.correct, true);
    assert.equal(r.points, 150, '開門 0.3 s 起算，1.2 s 內打對 +50');
  }
  {
    const { g, r } = slapAt(D + 4.0);
    assert.equal(g.state.dwellT, 4.0);
    assert.ok(g.state.dwellT > g.config.dwellPhases.alightEnd, '下車已結束');
    assert.equal(r.correct, true);
    assert.equal(r.points, 100, '超過 2 s 不加分');
  }
  {
    // 上車後第一段行駛中：門關著、還沒有人抱怨過他
    const t = departTime(door.boardIndex) + 5;
    assert.ok(door.grudgeFrom > t);
    const { g, r } = slapAt(t);
    assert.equal(g.state.phase, 'run', '門已關上、行駛中');
    assert.equal(r.correct, false);
    assert.equal(r.points, -150);
  }
  // 另一側開門：找一位車上期間遇到對側開門的擋門違規者
  let found = false;
  for (let seed = 0; seed < 300 && !found; seed++) {
    const h = createGame({ seed });
    for (const p of h.plan.passengers.filter((x) => x.kind === 'violator' && x.vtype === 'door')) {
      let k = p.boardIndex + 1;
      while (k < p.alightIndex && doorSideOf(k) === p.door[0]) k++;
      if (k >= p.alightIndex || !(arrivalTime(k) + 1.0 < p.grudgeFrom)) continue; // 被抱怨過之後就一直可打，這裡要找抱怨之前的

      found = true;
      const g = createGame({ seed });
      stepTo(g, arrivalTime(k) + 1.0);
      const r = tapAndSlap(g, p.id);
      assert.equal(g.state.phase, 'dwell');
      assert.notEqual(g.state.doorSide, p.door[0]);
      assert.equal(r.correct, false, `seed ${seed} 另一側開門`);
      break;
    }
  }
  assert.ok(found, '找不到遇到另一側開門的擋門違規者');
});

test('擋門違規者站門口中線；上下車的人從他兩側擠過；干擾者站門邊', () => {
  for (let seed = 0; seed < 50; seed++) {
    const g = createGame({ seed });
    for (const p of g.plan.passengers) {
      if (p.vtype !== 'door') continue;
      const spot = SPOTS[p.spot];
      const center = DOOR_Z[Number(p.door[1])];
      if (p.kind === 'violator') {
        assert.equal(spot.type, 'doorMid');
        assert.equal(spot.z, center);
        for (const k of p.intervals.map(([s]) => Math.round((s - 0.3 + 5) / 24.2))) { // arrivalTime(k) = 24.2k − 5
          for (const o of g.plan.passengers) {
            if (o.alightIndex === k && o.exitDoor === p.door) assert.ok(Math.abs(o.exitLane) > 0.3, `seed ${seed} #${o.id} 下車沒從旁邊擠過`);
            if (o.boardIndex === k && o.enterDoor === p.door) assert.ok(Math.abs(o.enterLane) > 0.3, `seed ${seed} #${o.id} 上車沒從旁邊擠過`);
          }
        }
      } else if (p.kind === 'decoy') {
        assert.equal(spot.type, 'door');
        assert.ok(Math.abs(spot.z - center) > 0.3, '干擾者靠門邊');
      }
    }
  }
});

test('擋門違規者整個開門期間都站在門中線不動、頭上有「……」', () => {
  const g0 = createGame({ seed: 5 });
  const door = g0.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'door');
  const D = door.intervals[0][0] - 0.3;
  const g = createGame({ seed: 5 });
  for (const dt of [0.5, 1.5, 2.6, 4.0, 4.9]) {
    stepTo(g, D + dt);
    const p = g.passengers.find((x) => x.id === door.id);
    assert.equal(p.look.dots, true, `dwellT ${dt}`);
    assert.equal(p.look.steppedOut, false);
    assert.equal(p.pos.z, DOOR_Z[Number(door.door[1])]);
  }
  stepTo(g, D + 5.2);
  assert.equal(g.passengers.find((x) => x.id === door.id).look.dots, false, '關門後不再成立');
});

test('開局違規者：1,000 種子 t=0 恰有一名外放短劇違規成立，站在玩家起點前方 1.5–3 m', () => {
  for (let seed = 0; seed < 1000; seed++) {
    const g = createGame({ seed });
    const ctx = g.contextAt(0);
    const on = g.passengers.filter((p) => isViolating(p, ctx));
    assert.equal(on.length, 1, `seed ${seed} t=0 違規 ${on.length} 人`);
    const [p] = on;
    assert.equal(p.vtype, 'drama');
    assert.equal(p.violationStart, 0);
    assert.equal(p.seated, false);
    assert.equal(p.look.phone, 'loud');
    assert.ok(p.alightIndex >= 2, '至少坐到 R05');
    const dz = p.pos.z - PLAYER_START.z, d = Math.hypot(p.pos.x - PLAYER_START.x, dz);
    assert.ok(dz > 0 && d >= 1.5 && d <= 3, `seed ${seed} 距離 ${d}`);
  }
});

test('背包判定（整局）：在橘燈區間打對，掉回黃燈後打錯', () => {
  let found = false;
  for (let seed = 0; seed < 200 && !found; seed++) {
    const g0 = createGame({ seed });
    for (const bp of g0.plan.passengers.filter((p) => p.kind === 'violator' && p.vtype === 'backpack')) {
      const [s, e] = bp.intervals[0];
      if (!(e + 1.5 < bp.exitTime && occupancyAt(g0.plan, e) < 24 && occupancyAt(g0.plan, e + 0.5) < 24)) continue;
      found = true;
      const g = createGame({ seed });
      stepTo(g, s + 0.1);
      assert.ok(g.state.occupancy >= 24);
      assert.equal(tapAndSlap(g, bp.id).correct, true);
      assert.equal(g.passengers.find((p) => p.id === bp.id).look.bag, 'hand');
      const g2 = createGame({ seed });
      stepTo(g2, e);
      const r = tapAndSlap(g2, bp.id);
      assert.ok(g2.state.occupancy < 24);
      assert.equal(r.correct, false);
      break;
    }
  }
  assert.ok(found, '找不到掉回黃燈仍在車上的背包違規者');
});

test('白拍包含拍到違規者卻猶豫沒打；之後仍可再拍再打', () => {
  const g0 = createGame({ seed: 21 });
  const v = g0.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'gum');
  const g = createGame({ seed: 21 });
  stepTo(g, v.violationStart + 1);
  assert.ok(g.tap(v.id, 1).ok);
  g.step(2.5);
  assert.equal(g.state.whiteTaps, 1);
  assert.equal(g.state.tapPhase, 'none');
  assert.equal(g.plan.passengers[v.id].corrected, false);
  assert.equal(tapAndSlap(g, v.id).correct, true);
  assert.equal(g.state.whiteTaps, 1);
});

test('違規起點：吃鹹酥雞（gum）／短劇開始前打算錯；開始後 1.9 s 內打對 +150', () => {
  for (const vtype of ['gum', 'drama']) {
    const g0 = createGame({ seed: 21 });
    const v = g0.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === vtype && !p.opener);
    {
      const g = createGame({ seed: 21 });
      stepTo(g, v.violationStart - 1.0);
      const r = tapAndSlap(g, v.id);
      assert.equal(r.correct, false, `${vtype} 起點前`);
      assert.equal(r.points, -150);
    }
    {
      const g = createGame({ seed: 21 });
      stepTo(g, v.violationStart + 1.4);
      const r = tapAndSlap(g, v.id);
      assert.equal(g.state.time - v.violationStart <= 1.9 + 1e-9, true);
      assert.equal(r.correct, true, `${vtype} 起點後`);
      assert.equal(r.points, 150);
      assert.equal(g.state.score, 150);
      assert.equal(g.state.caught[vtype], 1);
      const ev = g.drainEvents();
      assert.ok(ev.some((e) => e.type === 'violationStart' && e.id === v.id));
      assert.ok(ev.some((e) => e.type === 'slapOk') && ev.some((e) => e.type === 'corrected'));
    }
    {
      const g = createGame({ seed: 21 });
      stepTo(g, v.violationStart + 3);
      assert.equal(tapAndSlap(g, v.id).points, 100, '超過 2 s 不加分');
    }
  }
});

test('改正後再打：打對的人再被打一次算打錯', () => {
  const g0 = createGame({ seed: 21 });
  const v = g0.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'gum');
  const g = createGame({ seed: 21 });
  stepTo(g, v.violationStart + 1);
  assert.equal(tapAndSlap(g, v.id).correct, true);
  g.step(0.5);
  const r = tapAndSlap(g, v.id);
  assert.equal(r.correct, false);
  assert.equal(g.state.wrongSlaps, 1);
  assert.equal(g.state.score, 150 - 150);
});

test('失敗條件：打錯第 3 人觸發結局 A', () => {
  const g = createGame({ seed: 4 });
  g.step(30);
  const used = new Set();
  for (let i = 0; i < 3; i++) {
    const p = innocentAt(g, used);
    used.add(p.id);
    const r = tapAndSlap(g, p.id);
    assert.equal(r.correct, false);
    if (i < 2) assert.equal(g.state.ending, null);
  }
  assert.equal(g.state.ending, 'A');
  assert.equal(g.state.phase, 'ended');
  const r = g.results();
  assert.equal(r.ending, 'A');
  assert.equal(r.title, null);
  assert.equal(r.wrongSlaps, 3);
  assert.equal(g.tap(g.passengers[0].id, 1).ok, false);
});

test('失敗條件：第 6 次白拍不觸發，第 7 次白拍觸發結局 B', () => {
  const g = createGame({ seed: 4 });
  g.step(30);
  for (let i = 1; i <= 7; i++) {
    const p = innocentAt(g);
    assert.ok(g.tap(p.id, 1).ok);
    g.step(2.5);
    assert.equal(g.state.whiteTaps, i);
    if (i === 6) assert.equal(g.state.ending, null, '第 6 次不觸發');
    g.step(0.3);
  }
  assert.equal(g.state.ending, 'B');
  assert.equal(g.results().title, null);
});

test('拍完接著打的不算白拍；moveSpeedFactor 依人數', () => {
  const g = createGame({ seed: 4 });
  g.step(30);
  tapAndSlap(g, innocentAt(g).id);
  g.step(3);
  assert.equal(g.state.whiteTaps, 0);
  const f = g.moveSpeedFactor();
  assert.ok(f > 0 && f <= 1);
  const expect = 1 - (1 - 0.35) * Math.min(1, g.state.occupancy / 36);
  assert.ok(Math.abs(f - expect) < 1e-9, '紅燈 36 人時剩 35%，沒有其他倍率');
  g.setPlayer({ x: 0, z: 0 });
  assert.equal(g.moveSpeedFactor(), f);
});

test('擋門干擾者開門後 0.3–0.8 s 退出車門再回來', () => {
  const g = createGame({ seed: 2 });
  const d = g.plan.passengers.find((p) => p.kind === 'decoy' && p.vtype === 'door');
  const so = d.stepOuts[0];
  const D = arrivalTime(so.station);
  assert.ok(so.start - D >= 0.3 && so.start - D <= 0.8);
  stepTo(g, D + 2.0);
  assert.equal(g.passengers.find((p) => p.id === d.id).look.steppedOut, true);
  stepTo(g, D + 4.9);
  assert.equal(g.passengers.find((p) => p.id === d.id).look.steppedOut, false);
});

test('同種子整局重現', () => {
  const run = () => {
    const g = createGame({ seed: 99 });
    const log = [];
    while (!g.state.ending) { g.step(0.1); log.push(g.passengers.map((p) => `${p.id}:${p.pos.x.toFixed(3)},${p.pos.z.toFixed(3)}`).join('|')); }
    return log.join('\n');
  };
  assert.equal(run(), run());
});
