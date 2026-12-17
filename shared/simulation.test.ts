import { describe, expect, it } from "vitest";
import {
  BattleSimulation,
  BOTH_ARMS_REGEN_TIME,
  COUNTDOWN_DURATION,
  createEmptyInput,
  FIXED_DT,
  HEAD_MAX_HP,
  KO_SLOWMO_DURATION,
} from "./simulation";
import type { BattleEvent, PlayerInput, RobotLoadout } from "./types";

const LOADOUT_HAMMER: RobotLoadout = {
  name: "P1",
  leftWeapon: "hammer",
  rightWeapon: "hammer",
  theme: "cobalt",
};

const LOADOUT_SWORD: RobotLoadout = {
  name: "P2",
  leftWeapon: "sword",
  rightWeapon: "sword",
  theme: "crimson",
};

const LOADOUT_SHIELD: RobotLoadout = {
  name: "TANK",
  leftWeapon: "shield",
  rightWeapon: "fist",
  theme: "gold",
};

function advancePastCountdown(sim: BattleSimulation): void {
  const empty = createEmptyInput();
  const steps = Math.ceil((COUNTDOWN_DURATION + 0.1) / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    sim.step(FIXED_DT, empty, empty);
  }
}

function stepMany(
  sim: BattleSimulation,
  seconds: number,
  input0: PlayerInput,
  input1: PlayerInput,
): BattleEvent[] {
  const all: BattleEvent[] = [];
  const count = Math.ceil(seconds / FIXED_DT);
  for (let i = 0; i < count; i++) {
    all.push(...sim.step(FIXED_DT, input0, input1));
  }
  return all;
}

describe("BattleSimulation", () => {
  it("transitions from countdown to fighting", () => {
    const sim = new BattleSimulation(LOADOUT_HAMMER, LOADOUT_SWORD);
    expect(sim.phase).toBe("countdown");
    advancePastCountdown(sim);
    expect(sim.phase).toBe("fighting");
  });

  it("triggers Just Dodge slow-motion and boosts counter damage", () => {
    const sim = new BattleSimulation(LOADOUT_HAMMER, LOADOUT_SWORD);
    advancePastCountdown(sim);

    const p0: PlayerInput = { ...createEmptyInput(), holding: true, aimZone: "head" };
    const p1: PlayerInput = { ...createEmptyInput() };

    // P0 charges briefly then releases hammer punch
    stepMany(sim, 0.2, p0, p1);
    p0.holding = false;
    p0.releaseSeq += 1;
    sim.step(FIXED_DT, p0, p1);

    // Wait until just before hammer windup completes (~0.40s), then P1 snaps dodge
    stepMany(sim, 0.34, p0, p1);
    p1.dragX = 0.95;
    p1.dodgeSeq += 1;
    p1.dodgeDir = 1;

    const events = stepMany(sim, 0.25, p0, p1);
    const jd = events.find((e) => e.type === "just_dodge");
    expect(jd).toBeDefined();
    expect(sim.slowMo.active).toBe(true);
    expect(sim.slowMo.reason).toBe("just_dodge");
    expect(sim.slowMo.beneficiary).toBe(1);
    expect(sim.fighters[1].justDodgeBuffTimer).toBeGreaterThan(0);

    // P1 fires counter punch while P0 is slowed
    p1.dragX = 0;
    p1.aimZone = "head";
    p1.holding = true;
    stepMany(sim, 0.15, p0, p1);
    p1.holding = false;
    p1.releaseSeq += 1;
    const counterEvents = stepMany(sim, 0.55, p0, p1);
    const hit = counterEvents.find((e) => e.type === "hit");
    expect(hit).toBeDefined();
    if (hit && hit.type === "hit") {
      expect(hit.isCounter).toBe(true);
      expect(hit.damage).toBeGreaterThan(25);
    }
  });

  it("breaks both arms, stuns victim, and regenerates emergency fists", () => {
    const sim = new BattleSimulation(LOADOUT_HAMMER, LOADOUT_SWORD);
    advancePastCountdown(sim);

    const p0: PlayerInput = createEmptyInput();
    const p1: PlayerInput = createEmptyInput();

    // Break P1's left arm then right arm with charged Hammer hits
    for (const target of ["leftArm", "rightArm"] as const) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (
          (target === "leftArm" && sim.fighters[1].leftArm.broken) ||
          (target === "rightArm" && sim.fighters[1].rightArm.broken)
        ) {
          break;
        }
        p0.aimZone = target;
        p0.holding = true;
        stepMany(sim, 0.6, p0, p1);
        p0.holding = false;
        p0.releaseSeq += 1;
        stepMany(sim, 1.1, p0, p1);
      }
    }

    expect(sim.fighters[1].leftArm.broken).toBe(true);
    expect(sim.fighters[1].rightArm.broken).toBe(true);
    expect(sim.fighters[1].headHp).toBeGreaterThanOrEqual(1);

    // Wait out emergency arm regeneration timer
    const regenEvents = stepMany(sim, BOTH_ARMS_REGEN_TIME + 1.0, p0, p1);
    expect(regenEvents.some((e) => e.type === "arm_regen")).toBe(true);
    expect(sim.fighters[1].leftArm.broken).toBe(false);
    expect(sim.fighters[1].rightArm.broken).toBe(false);
    expect(sim.fighters[1].leftArm.weaponId).toBe("fist");
  });

  it("mitigates hits with shield unless broken by hammer", () => {
    const sim = new BattleSimulation(LOADOUT_SWORD, LOADOUT_SHIELD);
    advancePastCountdown(sim);

    const p0: PlayerInput = { ...createEmptyInput(), aimZone: "head", holding: true };
    const p1: PlayerInput = { ...createEmptyInput() };

    stepMany(sim, 0.35, p0, p1);
    p0.holding = false;
    p0.releaseSeq += 1;
    const events = stepMany(sim, 0.5, p0, p1);
    const hit = events.find((e) => e.type === "hit");
    expect(hit).toBeDefined();
    if (hit && hit.type === "hit") {
      expect(hit.blocked).toBe(true);
    }

    // Now test Mega Hammer (guardBreaker = true)
    const simHammer = new BattleSimulation(LOADOUT_HAMMER, LOADOUT_SHIELD);
    advancePastCountdown(simHammer);
    const h0: PlayerInput = { ...createEmptyInput(), aimZone: "head", holding: true };
    stepMany(simHammer, 0.4, h0, p1);
    h0.holding = false;
    h0.releaseSeq += 1;
    const hammerEvents = stepMany(simHammer, 0.8, h0, p1);
    const hammerHit = hammerEvents.find((e) => e.type === "hit");
    expect(hammerHit).toBeDefined();
    if (hammerHit && hammerHit.type === "hit") {
      expect(hammerHit.blocked).toBe(false);
    }
  });

  it("completes KO slow-motion and declares winner", () => {
    const sim = new BattleSimulation(LOADOUT_HAMMER, LOADOUT_SWORD);
    advancePastCountdown(sim);
    sim.fighters[1].headHp = 15;
    expect(sim.fighters[1].maxHeadHp).toBe(HEAD_MAX_HP);

    const p0: PlayerInput = { ...createEmptyInput(), aimZone: "head", holding: true };
    const p1: PlayerInput = createEmptyInput();

    stepMany(sim, 0.3, p0, p1);
    p0.holding = false;
    p0.releaseSeq += 1;
    const koEvents = stepMany(sim, 0.8, p0, p1);

    expect(koEvents.some((e) => e.type === "ko")).toBe(true);
    expect(sim.phase).toBe("ko_slowmo");
    expect(sim.winner).toBe(0);

    stepMany(sim, KO_SLOWMO_DURATION + 0.3, p0, p1);
    expect(sim.phase).toBe("finished");
  });
});
