// 《捷運搗蛋鬼》核心規則（docs/PRANKSTER-SPEC.md §5 驗收條件 1–4）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createGame } from '../src/core/game.js';
import { CONFIG } from '../src/core/config.js';
import { generatePlan } from '../src/core/generator.js';
import { computePrankResults, prankTitleFor, swingContact, doorZoneOf, doorsOpenAt } from '../src/core/prank.js';
import { SPOTS, HALF_WIDTH, BENCH_RUNS, BENCH_DEPTH, POLE_IN, DOOR_Z, sideSign } from '../src/core/layout.js';
import { arrivalTime, doorSideOf } from '../src/core/schedule.js';

const K = CONFIG.prank;
const P = (seed, config) => createGame({ seed, mode: 'prank', config });
const stepTo = (g, t) => { if (t > g.state.time) g.step(t - g.state.time); assert.ok(Math.abs(g.state.time - t) < 1e-6); };
const onBoard = (g) => g.passengers.filter((p) => g.state.time >= p.enterTime && g.state.time < p.exitTime && !p.look.steppedOut);
/**
 * 站到能甩到 p 的位置：p 在玩家身後 r 公尺，相對「正後方」往甩的方向偏 rel 弧度（0 = 正後方，一轉身就撞到）。
 * from：玩家站在 p 的哪個方位（弧度，0 = p 的 +z 側）。回傳甩包要用的 pose（已 setPlayer）。
 */
function backTo(g, p, { dir = 1, rel = 0, r = 0.55, from = 0 } = {}) {
  const x = p.pos.x + Math.sin(from) * r, z = p.pos.z + Math.cos(from) * r;
  const a = Math.atan2(p.pos.x - x, p.pos.z - z); // 玩家看 p 的方位
  const pose = { x, z, yaw: a - Math.PI - dir * rel };
  g.setPlayer(pose);
  return { ...pose, dir };
}
const swingAt = (g, p, o = {}) => g.swing(backTo(g, p, o));
/** 只留 p 一個能撞的人來甩（其他人暫時標成撞過，甩完還原） */
function swingOnly(g, p, o = {}) {
  for (const x of g.passengers) if (x !== p && !x.bumped) x.bumped = x.tmp = true;
  const r = swingAt(g, p, o);
  for (const x of g.plan.passengers) if (x.tmp) x.bumped = x.tmp = false;
  return r;
}
/** 站在離保全剛好 d 公尺的地方（保全→乘客 p 的射線上），把 p 搬到玩家正後方 0.55 m（只動這一幀的位置；step 之後會還原） */
function placeAtGuardDistance(g, p, d) {
  const gp = g.guard.pos, ux = p.pos.x - gp.x, uz = p.pos.z - gp.z, len = Math.hypot(ux, uz);
  const pose = { x: gp.x + (ux / len) * d, z: gp.z + (uz / len) * d, yaw: Math.atan2(ux, uz) - Math.PI, dir: 1 };
  p.pos.x = pose.x + (ux / len) * 0.55; p.pos.z = pose.z + (uz / len) * 0.55;
  g.setPlayer(pose);
  return pose;
}

/** 找一個保全在車上的時刻，而且車上有乘客離保全 lo–hi 公尺（沒被撞過） */
function guardMoment(g, lo, hi) {
  for (const v of g.guardVisits) {
    for (let t = v.enterTime + 3; t < v.exitTime - 3; t += 0.5) {
      if (t <= g.state.time) continue;
      stepTo(g, t);
      const gp = g.guard.pos;
      const p = onBoard(g).find((x) => { const d = Math.hypot(x.pos.x - gp.x, x.pos.z - gp.z); return !x.bumped && d >= lo && d <= hi; });
      if (p) return p;
    }
  }
  throw new Error('找不到合適的時刻');
}

test('模式選擇：預設仍是糾察隊；mode: prank 用同一份乘客計畫（人流、時刻、站位逐欄相同）', () => {
  const fp = (plan) => createHash('sha1').update(JSON.stringify(plan.passengers.map((p) => [p.id, p.kind, p.vtype, p.spot, p.boardIndex, p.alightIndex,
    p.enterTime, p.exitTime, p.enterDoor, p.exitDoor, p.door, p.bag, p.violationStart, p.behaviorStart, p.intervals, p.stepOuts, p.swap, p.doorSay]))).digest('hex');
  for (const seed of [1, 7, 42, 123, 999]) {
    const v = createGame({ seed }), p = P(seed);
    assert.equal(v.mode, 'vigilante');
    assert.equal(p.mode, 'prank');
    assert.equal(typeof v.callOut, 'function');
    assert.equal(v.swing, undefined);
    assert.equal(typeof p.swing, 'function');
    assert.equal(p.callOut, undefined);
    assert.equal(fp(p.plan), fp(v.plan));
    assert.equal(fp(p.plan), fp(generatePlan(seed)));
    assert.deepEqual(p.plan.occupancy, v.plan.occupancy);
    assert.equal(p.duration, 600);
  }
});

test('只有一般乘客：整局沒有任何違規外觀、台詞、讓座換位或擋門；也沒人站進長椅禁區', () => {
  const INNER = HALF_WIDTH - Math.max(BENCH_DEPTH, POLE_IN) - 0.04;
  for (const seed of [3, 7, 21]) {
    const g = P(seed);
    const swappers = g.plan.passengers.filter((p) => p.swap);
    assert.ok(swappers.length >= 2, '這顆種子在糾察隊模式有讓座換位');
    while (!g.state.ending) {
      g.step(0.25);
      for (const p of g.passengers) {
        const L = p.look;
        assert.ok(L.phone !== 'loud' && L.snack !== 'eat' && !L.nagging && !L.nagged && !L.blockingDoor && !L.crossArms && !L.dots && !L.taunt && !L.huh, `seed ${seed} #${p.id} 有違規外觀`);
        assert.equal(L.say, null, '沒人被撞就沒有任何泡泡');
        assert.equal(p.turned, false);
        if (p.swap && !p.walking) {
          const sp = SPOTS[p.spot];
          const settled = p.seated || (Math.abs(p.pos.x - sp.x) < 1e-6 && Math.abs(p.pos.z - sp.z) < 1e-6);
          if (g.state.time > p.enterTime + 12 && g.state.time < p.exitTime - 12) assert.ok(settled, `seed ${seed} #${p.id} 不該換位`);
        }
        if (!p.seated && SPOTS[p.spot].type !== 'seat') {
          const { x, z } = p.pos;
          const inBench = Math.abs(x) >= INNER && Math.abs(x) <= HALF_WIDTH && BENCH_RUNS.some(([z0, z1]) => z > z0 - 0.03 && z < z1 + 0.03);
          assert.ok(!inBench, `seed ${seed} t=${g.state.time} #${p.id} 在長椅禁區`);
        }
      }
    }
    assert.equal(g.state.ending, 'normal');
    assert.equal(g.state.time, 600);
  }
});

test('甩包的扇形：背後 0.3–0.8 m、從正後方往轉的反側掃 90°（右轉掃左後方、左轉掃右後方），起訖各多算背包半寬', () => {
  const pose = { x: 0, z: 0, yaw: 0 }; // 面向 +z；右手邊是 +x
  const at = (x, z, dir) => swingContact(pose, dir, { x, z }, K);
  assert.equal(at(0, -0.5, 1), 0, '正後方：一轉身就撞到');
  assert.equal(at(0, -0.5, -1), 0);
  assert.equal(at(-0.5, 0, 1), 1, '右轉 90°：包最後掃到原本的左邊');
  assert.equal(at(-0.5, 0, -1), null);
  assert.equal(at(0.5, 0, -1), 1, '左轉 90°：包最後掃到原本的右邊');
  assert.equal(at(0.5, 0, 1), null);
  assert.ok(Math.abs(at(-0.35, -0.35, 1) - 0.5) < 1e-9, '左後方 45°：掃到一半');
  assert.equal(at(0.35, -0.35, 1), null, '右後方 45°（超出背包半寬）：右轉掃不到');
  assert.ok(Math.abs(at(0.35, -0.35, -1) - 0.5) < 1e-9, '左轉才掃得到');
  assert.equal(at(0, 0.5, 1), null, '前面的人撞不到');
  assert.equal(at(0, 0.5, -1), null);
  // 半徑邊界
  assert.equal(at(0, -0.3, 1), 0); assert.equal(at(0, -0.29, 1), null);
  assert.equal(at(0, -0.8, 1), 0); assert.equal(at(0, -0.81, 1), null);
  // 背包半寬：0.5 m 處約 ±0.368 rad 的邊也算
  const pad = Math.asin(K.swingHalfWidth / 0.5), p = (rel) => ({ x: Math.sin(Math.PI + rel) * 0.5, z: Math.cos(Math.PI + rel) * 0.5 });
  assert.equal(swingContact(pose, 1, p(-pad + 0.01), K), 0, '起點那條邊往外一點點：算');
  assert.equal(swingContact(pose, 1, p(-pad - 0.01), K), null);
  assert.equal(swingContact(pose, 1, p(K.swingAngle + pad - 0.01), K), 1, '終點那條邊往外一點點：算');
  assert.equal(swingContact(pose, 1, p(K.swingAngle + pad + 0.01), K), null);
  // 朝向任意：yaw = 2 rad 時把整個圖形轉過去，結果相同
  const y = 2, rot = (x, z) => ({ x: x * Math.cos(y) + z * Math.sin(y), z: -x * Math.sin(y) + z * Math.cos(y) });
  for (const [x, z] of [[0, -0.5], [-0.5, 0], [-0.35, -0.35], [0.5, 0], [0, 0.5]]) {
    assert.equal(swingContact({ x: 3, z: -2, yaw: y }, 1, { x: 3 + rot(x, z).x, z: -2 + rot(x, z).z }, K)?.toFixed(9), at(x, z, 1)?.toFixed(9), `${x},${z}`);
  }
  // 長椅上坐著的人（|x| = 1.15）：站在走道邊（|x| ≤ 0.76）甩得到
  assert.ok(swingContact({ x: 0.76, z: 0, yaw: -Math.PI / 2 }, 1, { x: 1.15, z: 0 }, K) != null);
});

test('甩包撞人：掃到的人 +100；每位乘客整局只能被撞一次；面對他甩＝揮空，不扣分', () => {
  const g = P(7);
  g.step(1);
  assert.equal(g.state.guard.onBoard, false, '開局沒有保全');
  const [a] = onBoard(g);
  // 面對 a 甩：揮空
  for (const x of g.passengers) if (x !== a) x.bumped = x.tmp = true;
  const face = { x: a.pos.x, z: a.pos.z - 0.55, yaw: 0, dir: 1 };
  g.setPlayer(face);
  assert.deepEqual(g.state.swingReach, { right: 0, left: 0 });
  const w = g.swing(face);
  assert.deepEqual([w.ok, w.hits, w.fail, w.points], [true, [], false, 0]);
  assert.equal(g.state.score, 0);
  assert.equal(g.state.whiffs, 1);
  assert.deepEqual(g.drainEvents().filter((e) => e.type === 'whiff').length, 1);
  g.step(K.swingCooldown);
  // 背對 a 甩：撞到
  const pose = backTo(g, a, { dir: -1, rel: 0.4 });
  assert.deepEqual(g.state.swingReach, { right: 0, left: 1 }, '只有往左轉甩得到');
  const r = g.swing(pose);
  for (const x of g.plan.passengers) if (x.tmp) x.bumped = x.tmp = false;
  assert.equal(r.ok, true);
  assert.equal(r.fail, false);
  assert.equal(r.points, 100);
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0].id, a.id);
  assert.ok(Math.abs(r.hits[0].frac - 0.4 / K.swingAngle) < 1e-9);
  assert.ok(Math.abs(r.hits[0].delay - 0.4 / K.swingAngle * K.swingDuration) < 1e-6, '包掃到他的時刻');
  assert.equal(g.state.score, 100);
  assert.equal(g.state.bumps, 1);
  assert.ok(a.bumped);
  // 包還沒掃到他：還沒踉蹌、沒泡泡；掃到之後才有
  assert.ok(!a.look.stagger && !a.look.glare && a.look.say == null);
  const ev = g.drainEvents().filter((e) => e.type === 'bump');
  assert.deepEqual(ev.map((e) => [e.id, e.points, e.bonus]), [[a.id, 100, 0]]);
  assert.ok(Math.abs(ev[0].time - a.bumpedAt) < 1e-9 && a.bumpedAt > g.state.time);
  g.step(r.hits[0].delay);
  assert.ok(a.look.stagger && a.look.glare);
  assert.equal(a.look.say.set, 'bump');
  assert.ok(K.bumpLines.includes(a.look.say.text));
  // 同一位不能再撞
  g.step(K.swingCooldown);
  const again = swingOnly(g, a);
  assert.deepEqual(again.hits, [], '撞過的人掃到也不算');
  assert.equal(g.state.score, 100);
  const bumpedIds = g.plan.passengers.filter((p) => p.bumped).map((p) => p.id);
  assert.equal(new Set(bumpedIds).size, g.state.bumps, '每位只算一次');
  // 踉蹌與泡泡是暫時的，瞪人一直在
  g.step(K.bumpSayDuration + 0.1);
  assert.equal(a.look.say, null);
  assert.equal(a.look.stagger, false);
  assert.equal(a.look.glare, true);
});

test('一次甩到兩個人：照包掃到的先後各自計分，第二位算連撞 +150', () => {
  const g = P(7);
  g.step(1);
  const [a, b] = onBoard(g);
  for (const x of g.passengers) if (x !== a && x !== b) x.bumped = x.tmp = true;
  // 把 b 暫時搬到 a 旁邊：玩家背對 a（正後方），b 在左後方 60°
  const pose = backTo(g, a, { dir: 1, rel: 0 });
  const a60 = pose.yaw + Math.PI + Math.PI / 3, saved = { ...b.pos };
  b.pos.x = pose.x + Math.sin(a60) * 0.7; b.pos.z = pose.z + Math.cos(a60) * 0.7;
  assert.equal(g.state.swingReach.right, 2);
  const r = g.swing(pose);
  b.pos.x = saved.x; b.pos.z = saved.z;
  for (const x of g.plan.passengers) if (x.tmp) x.bumped = x.tmp = false;
  assert.deepEqual(r.hits.map((h) => [h.id, h.points, h.bonus]), [[a.id, 100, 0], [b.id, 150, 50]]);
  assert.ok(r.hits[0].delay < r.hits[1].delay, 'a 在正後方，先被掃到');
  assert.equal(r.points, 250);
  assert.equal(g.state.score, 250);
  assert.equal(g.state.bumps, 2);
  assert.equal(g.state.chains, 1);
  assert.deepEqual(g.drainEvents().filter((e) => e.type === 'bump').map((e) => [e.id, e.order, e.of]), [[a.id, 0, 2], [b.id, 1, 2]]);
});

test('甩包冷卻 1.2 s（從甩下去算，揮空也算）：1.199 s 還不行、1.2 s 可以；冷卻中按了不算一次甩', () => {
  const g = P(7);
  g.step(1);
  g.setPlayer({ x: 0, z: 400, yaw: 0 });
  const r = g.swing({ dir: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.hits, []);
  assert.equal(g.state.swingCooldown, K.swingCooldown);
  assert.equal(g.state.swinging, true);
  g.step(K.swingDuration);
  assert.equal(g.state.swinging, false);
  stepTo(g, 1 + K.swingCooldown - 0.001);
  assert.deepEqual(g.swing({ dir: -1 }), { ok: false, reason: 'cooldown', dir: -1, yaw0: 0, yaw1: -K.swingAngle, hits: [], fail: false, points: 0 });
  assert.equal(g.state.swings, 1);
  stepTo(g, 1 + K.swingCooldown);
  assert.equal(g.state.swingCooldown, 0);
  assert.equal(g.swing({ dir: -1 }).ok, true);
  assert.equal(g.state.swings, 2);
  assert.equal(g.state.whiffs, 2);
  assert.equal(g.state.score, 0, '揮空不扣分');
  // 冷卻中背對著人也撞不到
  const p = onBoard(g).find((x) => !x.bumped);
  g.step(0.5);
  assert.equal(swingAt(g, p).reason, 'cooldown');
  assert.equal(p.bumped, false);
});

test('能撞的人：月台上還沒上車、已經穿出車門的人不能撞；新上車的、坐著的可以', () => {
  const g = P(7);
  g.step(1);
  const seated = onBoard(g).find((p) => p.seated);
  const sx = Math.sign(seated.pos.x) * 0.76; // 站在走道邊、背對長椅
  const pose = { x: sx, z: seated.pos.z, yaw: Math.atan2(seated.pos.x - sx, 0) - Math.PI, dir: 1 };
  for (const p of g.passengers) if (p !== seated) p.bumped = true;
  assert.deepEqual(g.swing(pose).hits.map((h) => h.id), [seated.id], '坐著的人也能撞');

  const h = P(7);
  const boarder = h.plan.passengers.find((p) => p.boardIndex === 1);
  stepTo(h, boarder.listFrom + 0.05);
  assert.ok(h.passengers.includes(boarder), '已經出現在月台上');
  for (const p of h.passengers) if (p !== boarder) p.bumped = true;
  assert.equal(h.bumpable(boarder), false, '還沒穿過車門');
  assert.deepEqual(swingAt(h, boarder).hits, []);
  stepTo(h, boarder.enterTime + 0.01);
  assert.equal(h.bumpable(boarder), true);
  stepTo(h, boarder.enterTime + 1.3);
  assert.deepEqual(swingAt(h, boarder).hits.map((x) => x.id), [boarder.id], '新上車的乘客可以撞');

  const k = P(7);
  const leaver = k.plan.passengers.find((p) => p.alightIndex === 2);
  stepTo(k, leaver.exitTime - 0.05);
  assert.equal(k.bumpable(leaver), true, '走到門口、還沒穿出去');
  stepTo(k, leaver.exitTime + 0.01);
  assert.ok(k.passengers.includes(leaver), '還看得到他在月台上');
  assert.equal(k.bumpable(leaver), false, '已經穿出車門');
  for (const p of k.passengers) if (p !== leaver) p.bumped = true;
  assert.deepEqual(swingAt(k, leaver).hits, []);
});

test('連撞（跨兩次甩）：上一位被撞到後 2 s 內再撞到另一位 +150；超過 2 s 只有 +100', () => {
  const g = P(11);
  g.step(1);
  const [a, b, c, d] = onBoard(g);
  assert.equal(swingOnly(g, a).points, 100);
  g.step(2); // 剛好 2 s：算（rel = 0，包一轉身就掃到）
  const rb = swingOnly(g, b);
  assert.deepEqual(rb.hits.map((h) => [h.id, h.points, h.bonus]), [[b.id, 150, 50]]);
  assert.equal(g.state.score, 250);
  assert.equal(g.state.chains, 1);
  g.step(2.01); // 超過 2 s：不算
  assert.equal(swingOnly(g, c).points, 100);
  g.step(K.swingCooldown);
  assert.equal(swingOnly(g, d).points, 150, '連撞可以一直接下去');
  assert.equal(g.state.score, 500);
  assert.equal(g.results().chains, 2);
});

test('吃鹹酥雞：開局即可吃 +100；冷卻剛好 30 s（29.999 s 還不行、30 s 可以）；整局最多 20 口', () => {
  const g = P(7);
  assert.equal(g.state.eatCooldown, 0);
  assert.deepEqual(g.eat(), { ok: true, reason: null, fail: false, points: 100 });
  assert.equal(g.state.score, 100);
  assert.equal(g.state.eatCooldown, 30);
  assert.equal(g.state.eating, true);
  assert.deepEqual(g.eat(), { ok: false, reason: 'cooldown', fail: false, points: 0 });
  g.step(K.eatDuration);
  assert.equal(g.state.eating, false, '吃的動作 1.5 s');
  stepTo(g, 29.999);
  assert.equal(g.eat().reason, 'cooldown');
  assert.ok(Math.abs(g.state.eatCooldown - 0.001) < 1e-9);
  stepTo(g, 30);
  assert.equal(g.state.eatCooldown, 0);
  assert.equal(g.eat().points, 100);
  assert.equal(g.state.score, 200);
  assert.equal(g.state.eats, 2);
  // 每 30 s 一口吃到底（躲開保全）：0, 30, …, 570 共 20 口，第 21 口沒了
  g.setPlayer({ x: 0, z: 500 });
  for (let t = 60; t < 600; t += 30) { stepTo(g, t); assert.equal(g.eat().points, 100, `t=${t}`); }
  assert.equal(g.state.eats, 20);
  assert.equal(g.state.score, 2000);
  const h = P(7, { prank: { eatCooldown: 1 } });
  for (let i = 0; i < 20; i++) { assert.equal(h.eat().ok, true); h.step(1); }
  assert.equal(h.eat().reason, 'empty', '紙袋空了');
});

test('保全 7 m：剛好 7.0 m 吃＝失誤 −150；7.1 m 不算，照常 +100；被抓到也重新計 30 s 冷卻', () => {
  const g = P(7);
  const v = g.guardVisits[0];
  stepTo(g, v.enterTime + 5);
  assert.equal(g.state.guard.onBoard, true);
  const gp = g.guard.pos;
  g.setPlayer({ x: gp.x, z: gp.z + 7.1 });
  assert.ok(Math.abs(g.state.guard.distance - 7.1) < 1e-9);
  assert.equal(g.state.guard.inRange, false);
  assert.deepEqual(g.eat(), { ok: true, reason: null, fail: false, points: 100 });
  assert.equal(g.state.fails, 0);

  const h = P(7);
  stepTo(h, v.enterTime + 5);
  h.setPlayer({ x: h.guard.pos.x, z: h.guard.pos.z + 7 });
  assert.equal(h.state.guard.distance, 7);
  assert.equal(h.state.guard.inRange, true);
  assert.deepEqual(h.eat(), { ok: true, reason: null, fail: true, points: -150 });
  assert.equal(h.state.score, -150);
  assert.equal(h.state.fails, 1);
  assert.equal(h.state.eats, 0, '被抓到的那一口不算口數');
  assert.equal(h.state.eatCooldown, 30);
  assert.deepEqual(h.drainEvents().filter((e) => e.type === 'eatFail').map((e) => [e.points, e.count]), [[-150, 1]]);
  // 保全吹哨、指著玩家、喊話
  assert.equal(h.guard.look.whistle, true);
  assert.equal(h.guard.turned, true);
  assert.ok(K.guardLines.eat.includes(h.guard.look.say.text));
  h.step(K.whistleDuration + 0.1);
  assert.equal(h.guard.look.whistle, false);
  assert.equal(h.guard.look.say, null);
  // 只是走近不算失誤
  h.setPlayer({ x: h.guard.pos.x, z: h.guard.pos.z + 0.5 });
  h.step(5);
  assert.equal(h.state.fails, 1);
  assert.equal(h.state.score, -150);
});

test('保全 7 m：範圍內甩到人＝失誤 −150、不得分、那位仍算被撞過；7.0 算、7.1 不算；範圍內揮空不算失誤', () => {
  for (const [d, failed] of [[7, true], [7.1, false], [3, true]]) {
    const g = P(7);
    const p = guardMoment(g, d - 1, d + 1);
    let pose = placeAtGuardDistance(g, p, d);
    for (const x of g.passengers) if (x !== p) x.bumped = true;
    assert.ok(Math.abs(g.state.guard.distance - d) < 1e-9);
    // 先在範圍內往反方向揮空：不算失誤
    const miss = g.swing({ ...pose, dir: -1, yaw: pose.yaw + Math.PI }); // 面對他甩
    assert.deepEqual([miss.ok, miss.hits.length, miss.fail], [true, 0, false]);
    assert.equal(g.state.fails, 0, '揮空不算失誤');
    assert.equal(g.state.score, 0);
    g.step(K.swingCooldown);
    pose = placeAtGuardDistance(g, p, d);
    assert.ok(Math.abs(g.state.guard.distance - d) < 1e-9);
    const r = g.swing(pose);
    assert.equal(r.hits.length, 1);
    assert.equal(r.fail, failed, `${d} m`);
    assert.equal(r.points, failed ? -150 : 100);
    assert.equal(g.state.score, failed ? -150 : 100);
    assert.equal(g.state.fails, failed ? 1 : 0);
    assert.equal(g.state.bumps, failed ? 0 : 1);
    assert.equal(p.bumped, true, '失誤那位也算已被撞過');
    if (failed) {
      const ev = g.drainEvents().filter((e) => e.type === 'bumpFail');
      assert.deepEqual(ev.map((e) => [e.ids, e.points, e.count]), [[[p.id], -150, 1]]);
    }
  }
});

test('保全範圍內一甩撞到兩個人：只記一次失誤（−150），兩位都算撞過', () => {
  const g = P(7);
  const p = guardMoment(g, 2, 5);
  const q2 = onBoard(g).find((x) => x !== p && !x.bumped);
  for (const x of g.passengers) if (x !== p && x !== q2) x.bumped = true;
  const pose = backTo(g, p, { dir: 1, rel: 0, from: Math.atan2(g.guard.pos.x - p.pos.x, g.guard.pos.z - p.pos.z) });
  const a60 = pose.yaw + Math.PI + Math.PI / 3;
  q2.pos.x = pose.x + Math.sin(a60) * 0.6; q2.pos.z = pose.z + Math.cos(a60) * 0.6;
  assert.ok(g.state.guard.inRange);
  const r = g.swing(pose);
  assert.deepEqual(r.hits.map((h) => h.id), [p.id, q2.id]);
  assert.equal(r.fail, true);
  assert.equal(r.points, -150);
  assert.equal(g.state.fails, 1);
  assert.equal(g.state.score, -150);
  assert.equal(g.state.bumps, 0);
  assert.ok(p.bumped && q2.bumped);
});

test('保全不在車上（還在月台、已經下車、兩次來訪之間）整節車廂都安全', () => {
  const g = P(7);
  const v = g.guardVisits[0];
  stepTo(g, v.listFrom + 0.2);
  assert.ok(g.guard, '看得到他在月台上');
  assert.equal(g.guard.onBoard, false);
  assert.equal(g.state.guard.present, true);
  assert.equal(g.state.guard.distance, null);
  g.setPlayer({ x: g.guard.pos.x, z: g.guard.pos.z });
  assert.equal(g.eat().fail, false);
  stepTo(g, v.exitTime + 0.01);
  g.setPlayer({ x: g.guard.pos.x, z: g.guard.pos.z });
  assert.equal(g.state.guard.onBoard, false);
  stepTo(g, v.listUntil + 1);
  assert.equal(g.guard, null);
  assert.equal(g.state.guard.present, false);
  stepTo(g, v.exitTime + 31);
  assert.equal(g.eat().fail, false);
  assert.equal(g.state.fails, 0);
});

test('連撞被失誤打斷：失誤那一下不加分，之後 2 s 內再撞到人也不算連撞', () => {
  const g = P(7);
  const p = guardMoment(g, 6, 8);
  const others = onBoard(g).filter((x) => x !== p);
  const far = others.filter((x) => Math.hypot(x.pos.x - g.guard.pos.x, x.pos.z - g.guard.pos.z) > 8.5);
  assert.ok(far.length >= 2);
  assert.equal(swingOnly(g, far[0]).points, 100);
  g.step(K.swingCooldown);
  // 站在保全 6.9 m 處背對 p
  for (const x of g.passengers) if (x !== p && !x.bumped) x.bumped = x.tmp = true;
  assert.equal(g.swing(placeAtGuardDistance(g, p, 6.9)).fail, true);
  for (const x of g.plan.passengers) if (x.tmp) x.bumped = x.tmp = false;
  g.step(K.swingCooldown);
  assert.equal(swingOnly(g, far[1]).points, 100, '失誤中斷連撞');
  assert.equal(g.state.score, 50);
});

test('第 3 次失誤當下進結局 C（被請下車）；之後什麼都不能做、時間不再推進', () => {
  const g = P(7, { prank: { eatCooldown: 1 } });
  const v = g.guardVisits[0];
  stepTo(g, v.enterTime + 5);
  const near = () => g.setPlayer({ x: g.guard.pos.x, z: g.guard.pos.z + 2 });
  near(); assert.equal(g.eat().fail, true);
  g.step(1); near(); assert.equal(g.eat().fail, true);
  assert.equal(g.state.ending, null);
  assert.equal(g.state.fails, 2);
  g.step(1); near();
  const t = g.state.time;
  assert.equal(g.eat().fail, true);
  assert.equal(g.state.ending, 'C');
  assert.equal(g.state.phase, 'ended');
  assert.equal(g.state.fails, 3);
  assert.equal(g.state.score, -450);
  assert.equal(g.state.time, t);
  const ev = g.drainEvents();
  assert.deepEqual(ev.filter((e) => e.type === 'ending').map((e) => [e.ending, e.time]), [['C', t]]);
  assert.equal(ev.filter((e) => e.type === 'eatFail').pop().count, 3);
  assert.ok(K.guardLines.out.includes(g.guard.look.say.text), '最後一次喊的是請下車');
  assert.equal(g.eat().reason, 'ended');
  assert.equal(g.swing({ dir: 1 }).reason, 'ended');
  assert.deepEqual(g.state.swingReach, { right: 0, left: 0 });
  g.step(100);
  assert.equal(g.state.time, t);
  const r = g.results();
  assert.equal(r.ending, 'C');
  assert.equal(r.title, null);
  assert.equal(r.fails, 3);
  assert.equal(r.failBumps + r.failEats, 3, '失誤拆成撞人與吃兩種（罰單上的違規事實）');
  assert.equal(r.boarded, g.plan.passengers.filter((p) => p.enterTime <= t).length);
});

test('第 3 次失誤也可以是撞人；兩次失誤跑到 R28 仍是正常結算', () => {
  const g = P(7);
  for (let i = 0; i < 3; i++) {
    const p = guardMoment(g, 2, 5);
    assert.equal(swingOnly(g, p, { from: Math.atan2(g.guard.pos.x - p.pos.x, g.guard.pos.z - p.pos.z) }).fail, true);
    if (i < 2) { assert.equal(g.state.ending, null); g.step(K.swingCooldown); }
  }
  assert.equal(g.state.ending, 'C');
  assert.equal(g.state.score, -450);

  const h = P(7, { prank: { eatCooldown: 1 } });
  stepTo(h, h.guardVisits[0].enterTime + 5);
  for (let i = 0; i < 2; i++) { h.setPlayer({ x: h.guard.pos.x, z: h.guard.pos.z + 1 }); assert.equal(h.eat().fail, true); h.step(1); }
  h.setPlayer({ x: 0, z: 900 });
  const types = new Set();
  while (!h.state.ending) { h.step(0.2); for (const e of h.drainEvents()) types.add(e.type); }
  assert.equal(h.state.ending, 'normal');
  assert.equal(h.state.time, 600);
  assert.equal(h.state.station.code, 'R28');
  for (const t of ['depart', 'arrive', 'doorOpen', 'doorClose', 'guardWaiting', 'guardBoard', 'guardLeaving', 'guardAlight', 'ending']) assert.ok(types.has(t), t);
  const r = h.results();
  assert.equal(r.fails, 2);
  assert.equal(r.score, -300);
  assert.equal(r.boarded, h.plan.passengers.length, '分母＝整局上過車的乘客數');
  assert.equal(r.title, K.titles[K.titles.length - 1].title);
});

test('結算與稱號：撞到人數 ÷ 上過車的乘客數，門檻取自 config.prank.titles', () => {
  const ps = Array.from({ length: 100 }, (_, i) => ({ enterTime: i < 80 ? 10 : 700 }));
  const r = computePrankResults({ passengers: ps, time: 600, score: 4200, ending: 'normal', bumps: 40, chains: 4, eats: 3, bites: 4, fails: 1 });
  assert.equal(r.boarded, 80);
  assert.equal(r.ratio, 0.5);
  assert.deepEqual([r.bumps, r.eats, r.bites, r.maxEats, r.fails, r.maxFails, r.chains, r.score], [40, 3, 4, 20, 1, 3, 4, 4200]);
  const [top, mid, low, none] = K.titles;
  assert.ok(top.min > mid.min && mid.min > low.min && low.min > 0 && none.min === 0);
  assert.equal(prankTitleFor(top.min), top.title);
  assert.equal(prankTitleFor(top.min - 0.001), mid.title);
  assert.equal(prankTitleFor(mid.min), mid.title);
  assert.equal(prankTitleFor(low.min), low.title);
  assert.equal(prankTitleFor(low.min - 0.001), none.title);
  assert.equal(prankTitleFor(0), none.title);
  assert.equal(computePrankResults({ passengers: ps, time: 600, score: 0, ending: 'C', bumps: 40 }).title, null);
  assert.equal(computePrankResults({ passengers: [], time: 0, score: 0, ending: 'normal' }).ratio, 0);
});

test('短程版設定也能用：endStation 4 在東門正常結算', () => {
  const g = P(7, { endStation: CONFIG.shortEndStation });
  while (!g.state.ending) g.step(0.5);
  assert.equal(g.state.ending, 'normal');
  assert.equal(g.state.station.code, 'R07');
  assert.equal(g.results().boarded, g.plan.passengers.filter((p) => p.enterTime <= g.state.time).length);
});

test('走路速度：moveSpeedFactor 與糾察隊同一條擁擠曲線', () => {
  const a = createGame({ seed: 5 }), b = P(5);
  for (let t = 0; t < 600; t += 13) {
    a.step(13); b.step(13);
    if (a.state.ending) break;
    assert.equal(a.moveSpeedFactor(), b.moveSpeedFactor());
    assert.equal(a.state.occupancy, b.state.occupancy);
    assert.equal(a.state.light, b.state.light);
  }
});

// ---------- 卡門 ----------
const planFp = (plan) => createHash('sha1').update(JSON.stringify(plan.passengers.map((p) => [p.id, p.kind, p.vtype, p.spot, p.boardIndex, p.alightIndex,
  p.enterTime, p.exitTime, p.enterDoor, p.exitDoor, p.door, p.bag, p.violationStart, p.behaviorStart, p.intervals, p.stepOuts, p.swap, p.doorSay, p.enterLane, p.exitLane]))).digest('hex');
/** 站 k 從 door 穿門的乘客（上車＋下車） */
const crossersAt = (g, k, door) => g.plan.passengers.filter((p) => (p.boardIndex === k && p.enterDoor === door) || (p.alightIndex === k && p.exitDoor === door));
const doorSpot = (door, x = 1.1) => ({ x: sideSign(door[0]) * x, z: DOOR_Z[Number(door[1])] });
/** 站在 door 門口，從到站前 0.5 s 一路走到開門期結束（每 0.05 s 一步），回傳期間的事件 */
function holdDoor(g, k, door, x = 1.1) {
  const t0 = arrivalTime(k, g.config);
  stepTo(g, t0 - 0.5);
  const ev = [];
  while (g.state.time < t0 + g.config.dwellDuration && !g.state.ending) { g.setPlayer(doorSpot(door, x)); g.step(0.05); ev.push(...g.drainEvents()); }
  return ev;
}

test('卡門的門口區：開門那一側、|x| ≥ 0.95、|z − 門中心| ≤ 0.65；門只在停站、關門前算開著', () => {
  assert.equal(doorZoneOf({ x: 0.95, z: 2.5 }, 'R', K), 'R2');
  assert.equal(doorZoneOf({ x: 0.94, z: 2.5 }, 'R', K), null, '走道上不算');
  assert.equal(doorZoneOf({ x: 1.2, z: 2.5 + 0.65 }, 'R', K), 'R2');
  assert.equal(doorZoneOf({ x: 1.2, z: 2.5 + 0.66 }, 'R', K), null, '擋風玻璃外不算');
  assert.equal(doorZoneOf({ x: 1.2, z: -7.5 - 0.6 }, 'R', K), 'R0');
  assert.equal(doorZoneOf({ x: -1.2, z: 2.5 }, 'R', K), null, '另一側的門沒開');
  assert.equal(doorZoneOf({ x: -1.2, z: 2.5 }, 'L', K), 'L2');
  assert.equal(doorZoneOf({ x: 1.2, z: 0 }, 'R', K), null, '兩扇門之間');
  assert.equal(doorZoneOf({ x: 1.2, z: 2.5 }, null, K), null, '門沒開');
  const t1 = arrivalTime(1);
  assert.equal(doorsOpenAt(t1 - 0.1), null, '行駛中');
  assert.equal(doorsOpenAt(t1 + 0.1), doorSideOf(1));
  assert.equal(doorsOpenAt(t1 + CONFIG.dwellPhases.boardEnd), doorSideOf(1));
  assert.equal(doorsOpenAt(t1 + CONFIG.dwellPhases.boardEnd + 0.01), null, '關門中');
});

test('卡門：站在開著的門口，每位穿過那扇門的乘客 +25（每站每人一次）；被擋的人最多 2 位抱怨；上下車時刻與排程指紋不變', () => {
  const g = P(7), fp0 = planFp(g.plan);
  // 保全最早 R06 才上車：前兩站的門口沒有保全
  let k = 1, door = null, n = 0;
  for (k = 1; k <= 2 && n < 3; k++) for (let z = 0; z < 4; z++) { const d = `${doorSideOf(k)}${z}`, c = crossersAt(g, k, d).length; if (c > n) { n = c; door = d; } }
  k--;
  assert.ok(n >= 3, `站 ${k} 門 ${door} 有 ${n} 人穿門`);
  const times = g.plan.passengers.map((p) => [p.enterTime, p.exitTime]);
  const ev = holdDoor(g, k, door);
  const blocks = ev.filter((e) => e.type === 'block');
  assert.equal(blocks.length, n, '每位穿門的人都算一次');
  assert.deepEqual(blocks.map((e) => e.id).sort(), crossersAt(g, k, door).map((p) => p.id).sort());
  assert.ok(blocks.every((e) => e.points === 25 && !e.caught && e.door === door));
  assert.equal(g.state.score, 25 * n);
  assert.equal(g.state.blocks, n);
  assert.equal(g.state.chains, 0, '卡門沒有連撞加成');
  const said = g.plan.passengers.filter((p) => p.blockSay);
  assert.equal(said.length, Math.min(2, n), '最多 2 位開口');
  for (const p of said) assert.ok(CONFIG.sayLines[p.blockSay.set].includes(CONFIG.sayLines[p.blockSay.set][p.blockSay.line]));
  assert.deepEqual(g.plan.passengers.map((p) => [p.enterTime, p.exitTime]), times, '上下車時刻不變');
  assert.equal(planFp(g.plan), fp0, '排程指紋不變');
  assert.equal(planFp(g.plan), planFp(generatePlan(7)));
  // 同一站繼續站著也不會再算（沒有新的人穿門）
  g.setPlayer(doorSpot(door)); g.step(3);
  assert.equal(g.state.blocks, n);
  const r = g.results();
  assert.deepEqual([r.blocks, r.blockPoints, r.failBlocks], [n, 25 * n, 0]);
  assert.equal(r.ratio, r.bumps / r.boarded, '卡門不算進稱號比例');
});

test('卡門：門口外（走道上、另一側、兩門之間）或門沒開都不算；站在門口時 state.blocking 是那扇門', () => {
  const g = P(7);
  const k = 1, side = doorSideOf(k);
  const busiest = [0, 1, 2, 3].map((z) => `${side}${z}`).sort((a, b) => crossersAt(g, k, b).length - crossersAt(g, k, a).length)[0];
  for (const [x, label] of [[0.9, '走道上'], [-1.1, '另一側']]) {
    const h = P(7);
    holdDoor(h, k, busiest, x);
    assert.equal(h.state.blocks, 0, label);
  }
  const h = P(7);
  stepTo(h, arrivalTime(k) - 1);
  h.setPlayer(doorSpot(busiest));
  assert.equal(h.state.blocking, null, '行駛中門沒開');
  stepTo(h, arrivalTime(k) + 1);
  h.setPlayer(doorSpot(busiest));
  assert.equal(h.state.blocking, busiest);
  h.setPlayer({ x: 0, z: 0 });
  assert.equal(h.state.blocking, null);
});

test('卡門被保全看到：保全 7 m 內擋到人不得分，同一次開門最多記一次失誤（−150）', () => {
  let found = null;
  for (const seed of [7, 9, 11, 13, 21, 42]) {
    const g = P(seed);
    for (const v of g.guardVisits) for (let k = v.board + 1; k < v.alight && !found; k++) {
      const t = arrivalTime(k, g.config);
      if (t <= g.state.time) continue;
      stepTo(g, t);
      const side = doorSideOf(k), gp = g.guard.pos;
      for (let z = 0; z < 4 && !found; z++) {
        const d = `${side}${z}`, sp = doorSpot(d);
        if (crossersAt(g, k, d).length >= 2 && g.guard.onBoard && Math.hypot(sp.x - gp.x, sp.z - gp.z) < 2.5) found = { seed, k, door: d };
      }
    }
    if (found) break;
  }
  assert.ok(found, '找得到保全在門邊、那扇門至少兩人穿門的停站');
  const g = P(found.seed);
  const n = crossersAt(g, found.k, found.door).length;
  const ev = holdDoor(g, found.k, found.door);
  const fails = ev.filter((e) => e.type === 'blockFail');
  assert.equal(fails.length, 1, '一次開門只記一次失誤');
  assert.deepEqual([fails[0].door, fails[0].points, fails[0].count], [found.door, -150, 1]);
  assert.equal(ev.filter((e) => e.type === 'block').length, n - 1);
  assert.ok(ev.filter((e) => e.type === 'block').every((e) => e.caught && e.points === 0));
  assert.equal(g.state.fails, 1);
  assert.equal(g.state.failBlocks, 1);
  assert.equal(g.state.blocks, 0);
  assert.equal(g.state.score, -150);
});

