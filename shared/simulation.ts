import type {
  ArmSide,
  ArmState,
  BattleEvent,
  BattleSnapshot,
  FighterState,
  MatchPhase,
  PlayerInput,
  RobotLoadout,
  SlowMoState,
  TargetZone,
  WeaponId,
} from "./types";
import { WEAPONS } from "./weapons";

export const FIXED_DT = 1 / 60;
export const HEAD_MAX_HP = 150;
export const COUNTDOWN_DURATION = 2.6;
export const JUST_DODGE_WINDOW = 0.30;
export const JUST_DODGE_SLOWMO_DURATION = 1.45;
export const JUST_DODGE_WORLD_SCALE = 0.22;
export const JUST_DODGE_DODGER_SCALE = 1.08;
export const JUST_DODGE_COUNTER_MULT = 1.55;
export const ARM_BREAK_SLOWMO_DURATION = 0.45;
export const BOTH_ARMS_STUN_DURATION = 1.5;
export const BOTH_ARMS_REGEN_TIME = 4.5;
export const KO_SLOWMO_DURATION = 2.4;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

export function createEmptyInput(): PlayerInput {
  return {
    holding: false,
    dragX: 0,
    aimZone: "head",
    releaseSeq: 0,
    dodgeSeq: 0,
    dodgeDir: 0,
    preferredArm: null,
    clientTime: 0,
  };
}

function createArmState(weaponId: WeaponId): ArmState {
  const spec = WEAPONS[weaponId];
  return {
    weaponId,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    broken: false,
    phase: "idle",
    phaseTimer: 0,
    phaseDuration: 0,
    charge: 0,
    targetZone: "head",
    hasHit: false,
    wasJustDodged: false,
    isCounter: false,
    guardActive: false,
  };
}

function createFighterState(id: 0 | 1, loadout: RobotLoadout): FighterState {
  return {
    id,
    loadout: { ...loadout },
    headHp: HEAD_MAX_HP,
    maxHeadHp: HEAD_MAX_HP,
    sway: 0,
    swayVelocity: 0,
    dodgeTimer: 99,
    dodgeDirection: 0,
    activeArm: "right",
    leftArm: createArmState(loadout.leftWeapon),
    rightArm: createArmState(loadout.rightWeapon),
    hitFlash: 0,
    stunTimer: 0,
    bothArmsBrokenTimer: 0,
    justDodgeBuffTimer: 0,
    comboCount: 0,
    lastReleaseSeq: 0,
    lastDodgeSeq: 0,
  };
}

export class BattleSimulation {
  public tick = 0;
  public phase: MatchPhase = "countdown";
  public countdown = COUNTDOWN_DURATION;
  public elapsed = 0;
  public winner: 0 | 1 | -1 = -1;
  public hitStop = 0;
  public slowMo: SlowMoState = {
    active: false,
    reason: "none",
    beneficiary: -1,
    timeScale: 1,
    remaining: 0,
  };
  public fighters: [FighterState, FighterState];

  constructor(loadout0: RobotLoadout, loadout1: RobotLoadout) {
    this.fighters = [
      createFighterState(0, loadout0),
      createFighterState(1, loadout1),
    ];
  }

  public reset(loadout0: RobotLoadout, loadout1: RobotLoadout): void {
    this.tick = 0;
    this.phase = "countdown";
    this.countdown = COUNTDOWN_DURATION;
    this.elapsed = 0;
    this.winner = -1;
    this.hitStop = 0;
    this.slowMo = {
      active: false,
      reason: "none",
      beneficiary: -1,
      timeScale: 1,
      remaining: 0,
    };
    this.fighters = [
      createFighterState(0, loadout0),
      createFighterState(1, loadout1),
    ];
  }

  public getSnapshot(): BattleSnapshot {
    return {
      tick: this.tick,
      phase: this.phase,
      countdown: this.countdown,
      elapsed: this.elapsed,
      winner: this.winner,
      hitStop: this.hitStop,
      slowMo: { ...this.slowMo },
      fighters: [
        this.cloneFighter(this.fighters[0]),
        this.cloneFighter(this.fighters[1]),
      ],
    };
  }

  private cloneFighter(f: FighterState): FighterState {
    return {
      ...f,
      loadout: { ...f.loadout },
      leftArm: { ...f.leftArm },
      rightArm: { ...f.rightArm },
    };
  }

  public step(
    dt: number,
    input0: PlayerInput,
    input1: PlayerInput,
    guestLatencyBonus = 0,
  ): BattleEvent[] {
    const events: BattleEvent[] = [];
    this.tick += 1;

    if (this.phase === "finished") {
      return events;
    }

    // Brief hitstop freeze for crunchy impact feel
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      return events;
    }

    // Countdown before fighting begins
    if (this.phase === "countdown") {
      this.countdown -= dt;
      // Allow players to gently test sway during countdown
      this.updateSway(this.fighters[0], input0, dt);
      this.updateSway(this.fighters[1], input1, dt);
      // Sync release seq so pre-fight clicks don't fire on frame 1
      this.fighters[0].lastReleaseSeq = input0.releaseSeq;
      this.fighters[1].lastReleaseSeq = input1.releaseSeq;
      this.fighters[0].lastDodgeSeq = input0.dodgeSeq;
      this.fighters[1].lastDodgeSeq = input1.dodgeSeq;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = "fighting";
      }
      return events;
    }

    // Update slow-mo timer in real time
    if (this.slowMo.active) {
      this.slowMo.remaining -= dt;
      if (this.slowMo.remaining <= 0) {
        const prevReason = this.slowMo.reason;
        this.slowMo = {
          active: false,
          reason: "none",
          beneficiary: -1,
          timeScale: 1,
          remaining: 0,
        };
        if (prevReason === "ko" && this.phase === "ko_slowmo") {
          this.phase = "finished";
          return events;
        }
      }
    }

    const inputs: [PlayerInput, PlayerInput] = [input0, input1];

    // Effective per-fighter dt (asymmetric during Just Dodge!)
    const getFighterDt = (id: 0 | 1): number => {
      if (!this.slowMo.active) return dt;
      if (this.slowMo.reason === "just_dodge") {
        return this.slowMo.beneficiary === id
          ? dt * JUST_DODGE_DODGER_SCALE
          : dt * this.slowMo.timeScale;
      }
      return dt * this.slowMo.timeScale;
    };

    const dt0 = getFighterDt(0);
    const dt1 = getFighterDt(1);
    const dts: [number, number] = [dt0, dt1];

    if (this.phase === "fighting") {
      this.elapsed += this.slowMo.active ? dt * this.slowMo.timeScale : dt;
    }

    // 1. Update fighter timers, sway, and input handling
    for (let i = 0; i < 2; i++) {
      const id = i as 0 | 1;
      const fighter = this.fighters[id];
      const fdt = dts[id];

      fighter.hitFlash = Math.max(0, fighter.hitFlash - dt * 3.8);
      fighter.dodgeTimer = Math.min(99, fighter.dodgeTimer + dt);

      if (fighter.justDodgeBuffTimer > 0) {
        fighter.justDodgeBuffTimer = Math.max(
          0,
          fighter.justDodgeBuffTimer - dt,
        );
      }

      if (fighter.stunTimer > 0) {
        fighter.stunTimer = Math.max(0, fighter.stunTimer - fdt);
      }

      // Emergency bare-fist regeneration if both arms are broken
      if (fighter.leftArm.broken && fighter.rightArm.broken) {
        fighter.bothArmsBrokenTimer -= fdt;
        if (fighter.bothArmsBrokenTimer <= 0 && this.phase === "fighting") {
          this.regenerateEmergencyArms(fighter);
          events.push({ type: "arm_regen", fighter: id });
        }
      }

      if (this.phase === "fighting") {
        this.updateSway(fighter, inputs[id], fdt);
        this.updateFighterActions(fighter, inputs[id], fdt, events);
      }
    }

    // 2. Advance arm state machines & resolve punch hits / dodges
    for (let i = 0; i < 2; i++) {
      const attackerId = i as 0 | 1;
      const defenderId = (1 - i) as 0 | 1;
      const attacker = this.fighters[attackerId];
      const defender = this.fighters[defenderId];
      const fdt = dts[attackerId];
      const dodgeBonus = defenderId === 1 ? guestLatencyBonus : 0;

      this.updateArm(
        attacker,
        defender,
        "left",
        fdt,
        dodgeBonus,
        events,
      );
      this.updateArm(
        attacker,
        defender,
        "right",
        fdt,
        dodgeBonus,
        events,
      );
    }

    return events;
  }

  private updateSway(
    fighter: FighterState,
    input: PlayerInput,
    fdt: number,
  ): void {
    const prevSway = fighter.sway;
    const stunned = fighter.stunTimer > 0;
    const targetSway = stunned ? 0 : clamp(input.dragX * 1.15, -1, 1);

    // Explicit quick-dodge impulse
    if (input.dodgeSeq !== fighter.lastDodgeSeq) {
      fighter.lastDodgeSeq = input.dodgeSeq;
      if (!stunned && input.dodgeDir !== 0) {
        fighter.dodgeTimer = 0;
        fighter.dodgeDirection = input.dodgeDir;
      }
    }

    const followRate = 15;
    const alpha = 1 - Math.exp(-followRate * fdt);
    fighter.sway = lerp(fighter.sway, targetSway, alpha);
    fighter.swayVelocity = fdt > 0.0001 ? (fighter.sway - prevSway) / fdt : 0;

    // Also trigger dodge timing window when player briskly sways to left/right
    if (
      !stunned &&
      Math.abs(fighter.swayVelocity) > 2.3 &&
      Math.abs(targetSway) >= 0.36
    ) {
      const dir: -1 | 1 = fighter.swayVelocity > 0 ? 1 : -1;
      if (fighter.dodgeTimer > 0.14 || fighter.dodgeDirection !== dir) {
        fighter.dodgeTimer = 0;
        fighter.dodgeDirection = dir;
      }
    }
  }

  private getArm(fighter: FighterState, side: ArmSide): ArmState {
    return side === "left" ? fighter.leftArm : fighter.rightArm;
  }

  private getOtherSide(side: ArmSide): ArmSide {
    return side === "left" ? "right" : "left";
  }

  private pickAvailableArm(
    fighter: FighterState,
    preferred: ArmSide | null,
  ): ArmSide | null {
    if (preferred && !this.getArm(fighter, preferred).broken) {
      return preferred;
    }
    const current = this.getArm(fighter, fighter.activeArm);
    if (!current.broken) return fighter.activeArm;
    const other = this.getOtherSide(fighter.activeArm);
    if (!this.getArm(fighter, other).broken) {
      fighter.activeArm = other;
      return other;
    }
    return null;
  }

  private updateFighterActions(
    fighter: FighterState,
    input: PlayerInput,
    fdt: number,
    events: BattleEvent[],
  ): void {
    const stunned = fighter.stunTimer > 0;
    const chosenSide = this.pickAvailableArm(fighter, input.preferredArm);

    // Update passive shield guard status
    for (const side of ["left", "right"] as const) {
      const arm = this.getArm(fighter, side);
      const spec = WEAPONS[arm.weaponId];
      arm.guardActive =
        !stunned &&
        !arm.broken &&
        spec.id === "shield" &&
        (arm.phase === "idle" || arm.phase === "charging");
    }

    if (!chosenSide || stunned) {
      // Cancel charging if stunned
      for (const side of ["left", "right"] as const) {
        const arm = this.getArm(fighter, side);
        if (arm.phase === "charging") {
          arm.phase = "idle";
          arm.charge = 0;
        }
      }
      fighter.lastReleaseSeq = input.releaseSeq;
      return;
    }

    const arm = this.getArm(fighter, chosenSide);
    const otherArm = this.getArm(fighter, this.getOtherSide(chosenSide));
    const otherBusy =
      otherArm.phase === "windup" || otherArm.phase === "active";

    // Handle charging while holding pointer
    if (input.holding && !otherBusy) {
      if (arm.phase === "idle") {
        arm.phase = "charging";
        arm.phaseTimer = 0;
        arm.charge = 0.08;
        arm.targetZone = input.aimZone;
      } else if (arm.phase === "charging") {
        const spec = WEAPONS[arm.weaponId];
        const chargeSpeed = fighter.justDodgeBuffTimer > 0 ? 1.85 : 1.0;
        arm.charge = clamp(
          arm.charge + (fdt * chargeSpeed) / spec.chargeTime,
          0,
          1,
        );
        arm.targetZone = input.aimZone;
      }
    }

    // Handle punch release
    if (input.releaseSeq !== fighter.lastReleaseSeq) {
      fighter.lastReleaseSeq = input.releaseSeq;
      if (
        !otherBusy &&
        (arm.phase === "charging" || arm.phase === "idle")
      ) {
        const spec = WEAPONS[arm.weaponId];
        const isCounter = fighter.justDodgeBuffTimer > 0;
        arm.phase = "windup";
        arm.phaseTimer = 0;
        arm.phaseDuration = isCounter
          ? spec.windupDuration * 0.68
          : spec.windupDuration;
        arm.charge = Math.max(arm.charge, isCounter ? 0.65 : 0.18);
        arm.targetZone = input.aimZone;
        arm.hasHit = false;
        arm.wasJustDodged = false;
        arm.isCounter = isCounter;

        events.push({
          type: "punch_launch",
          attacker: fighter.id,
          arm: chosenSide,
          weaponId: arm.weaponId,
          target: arm.targetZone,
          charge: arm.charge,
          isCounter,
        });

        // Alternate to other arm for next punch if intact
        const nextSide = this.getOtherSide(chosenSide);
        if (!this.getArm(fighter, nextSide).broken) {
          fighter.activeArm = nextSide;
        }
      }
    } else if (!input.holding && arm.phase === "charging") {
      // Safety fallback if holding dropped without seq increment
      arm.phase = "idle";
      arm.charge = 0;
    }
  }

  private updateArm(
    attacker: FighterState,
    defender: FighterState,
    side: ArmSide,
    fdt: number,
    dodgeLatencyBonus: number,
    events: BattleEvent[],
  ): void {
    const arm = this.getArm(attacker, side);
    if (arm.broken || arm.phase === "idle" || arm.phase === "charging") {
      return;
    }

    const spec = WEAPONS[arm.weaponId];
    arm.phaseTimer += fdt;

    if (arm.phase === "windup") {
      if (arm.phaseTimer >= arm.phaseDuration) {
        arm.phase = "active";
        arm.phaseTimer = 0;
        arm.phaseDuration = spec.activeDuration;
        arm.hasHit = false;
      }
      return;
    }

    if (arm.phase === "active") {
      // Resolve impact roughly 25% into the active extension frame
      if (
        !arm.hasHit &&
        this.phase === "fighting" &&
        arm.phaseTimer >= arm.phaseDuration * 0.2
      ) {
        arm.hasHit = true;
        this.resolvePunchImpact(
          attacker,
          defender,
          side,
          arm,
          dodgeLatencyBonus,
          events,
        );
      }

      if (arm.phaseTimer >= arm.phaseDuration) {
        arm.phase = "recover";
        arm.phaseTimer = 0;
        arm.phaseDuration = arm.wasJustDodged
          ? spec.recoverDuration * 1.75
          : spec.recoverDuration;
      }
      return;
    }

    if (arm.phase === "recover") {
      if (arm.phaseTimer >= arm.phaseDuration) {
        arm.phase = "idle";
        arm.phaseTimer = 0;
        arm.phaseDuration = 0;
        arm.charge = 0;
        arm.hasHit = false;
        arm.wasJustDodged = false;
        arm.isCounter = false;
      }
    }
  }

  private resolvePunchImpact(
    attacker: FighterState,
    defender: FighterState,
    attackerSide: ArmSide,
    arm: ArmState,
    dodgeLatencyBonus: number,
    events: BattleEvent[],
  ): void {
    const spec = WEAPONS[arm.weaponId];

    // Check whether defender dodged the attack
    const dodged = this.checkDodged(attacker, defender, attackerSide, arm);

    if (dodged) {
      const effectiveWindow =
        JUST_DODGE_WINDOW + clamp(dodgeLatencyBonus, 0, 0.12);
      const isJustDodge =
        defender.dodgeTimer <= effectiveWindow &&
        !arm.isCounter &&
        this.phase === "fighting";

      if (isJustDodge) {
        arm.wasJustDodged = true;
        defender.justDodgeBuffTimer = JUST_DODGE_SLOWMO_DURATION;
        this.slowMo = {
          active: true,
          reason: "just_dodge",
          beneficiary: defender.id,
          timeScale: JUST_DODGE_WORLD_SCALE,
          remaining: JUST_DODGE_SLOWMO_DURATION,
        };
        this.hitStop = 0.08;
        attacker.comboCount = 0;
        const dodgeDir: -1 | 1 = defender.sway >= 0 ? 1 : -1;
        events.push({
          type: "just_dodge",
          dodger: defender.id,
          attacker: attacker.id,
          attackerArm: attackerSide,
          dodgeDir,
        });
      } else {
        attacker.comboCount = 0;
        events.push({
          type: "whiff",
          attacker: attacker.id,
          arm: attackerSide,
        });
      }
      return;
    }

    // Punch lands!
    let target: TargetZone = arm.targetZone;
    // Redirect to head if targeted arm is already broken
    if (
      (target === "leftArm" && defender.leftArm.broken) ||
      (target === "rightArm" && defender.rightArm.broken)
    ) {
      target = "head";
    }

    let damage = lerp(spec.baseDamage, spec.maxChargeDamage, arm.charge);
    if (arm.isCounter) {
      damage *= JUST_DODGE_COUNTER_MULT;
      attacker.justDodgeBuffTimer = 0;
      if (
        this.slowMo.active &&
        this.slowMo.reason === "just_dodge" &&
        this.slowMo.beneficiary === attacker.id
      ) {
        this.slowMo = {
          active: false,
          reason: "none",
          beneficiary: -1,
          timeScale: 1,
          remaining: 0,
        };
      }
    }

    // Shield guard mitigation check
    let blocked = false;
    if (!spec.guardBreaker) {
      const guardingLeft = defender.leftArm.guardActive;
      const guardingRight = defender.rightArm.guardActive;
      const shieldCovers =
        (target === "leftArm" && guardingLeft) ||
        (target === "rightArm" && guardingRight) ||
        (target === "head" && (guardingLeft || guardingRight));

      if (shieldCovers) {
        blocked = true;
        damage *= 1 - WEAPONS.shield.guardReduction;
      }
    }

    attacker.comboCount += 1;
    defender.hitFlash = 1.0;

    if (target === "leftArm" || target === "rightArm") {
      const defArm = target === "leftArm" ? defender.leftArm : defender.rightArm;
      const armDamage = Math.round(damage * spec.armDamageMultiplier);
      defArm.hp = Math.max(0, defArm.hp - armDamage);

      events.push({
        type: "hit",
        attacker: attacker.id,
        defender: defender.id,
        arm: attackerSide,
        target,
        damage: armDamage,
        blocked,
        isCounter: arm.isCounter,
        weaponId: arm.weaponId,
        remainingHp: defArm.hp,
      });

      if (defArm.hp <= 0 && !defArm.broken) {
        defArm.broken = true;
        defArm.phase = "broken";
        defArm.charge = 0;
        defArm.guardActive = false;

        // Small shock damage to head (never KOs directly so face-KO stays iconic)
        defender.headHp = Math.max(1, defender.headHp - 8);

        const bothBroken =
          defender.leftArm.broken && defender.rightArm.broken;
        if (bothBroken) {
          defender.stunTimer = BOTH_ARMS_STUN_DURATION;
          defender.bothArmsBrokenTimer = BOTH_ARMS_REGEN_TIME;
        } else {
          defender.activeArm = target === "leftArm" ? "right" : "left";
        }

        this.hitStop = 0.12;
        if (!this.slowMo.active || this.slowMo.reason !== "ko") {
          this.slowMo = {
            active: true,
            reason: "arm_break",
            beneficiary: -1,
            timeScale: 0.28,
            remaining: ARM_BREAK_SLOWMO_DURATION,
          };
        }

        events.push({
          type: "arm_break",
          victim: defender.id,
          brokenArm: target === "leftArm" ? "left" : "right",
          bothBroken,
        });
      } else {
        this.hitStop = arm.isCounter ? 0.1 : 0.05 + arm.charge * 0.035;
      }
      return;
    }

    // Head hit!
    const headDamage = Math.round(damage);
    defender.headHp = Math.max(0, defender.headHp - headDamage);

    events.push({
      type: "hit",
      attacker: attacker.id,
      defender: defender.id,
      arm: attackerSide,
      target: "head",
      damage: headDamage,
      blocked,
      isCounter: arm.isCounter,
      weaponId: arm.weaponId,
      remainingHp: defender.headHp,
    });

    if (defender.headHp <= 0) {
      this.phase = "ko_slowmo";
      this.winner = attacker.id;
      this.hitStop = 0.15;
      this.slowMo = {
        active: true,
        reason: "ko",
        beneficiary: -1,
        timeScale: 0.15,
        remaining: KO_SLOWMO_DURATION,
      };
      events.push({
        type: "ko",
        winner: attacker.id,
        loser: defender.id,
        finishingArm: attackerSide,
        finishingWeapon: arm.weaponId,
      });
    } else {
      this.hitStop = arm.isCounter ? 0.11 : 0.055 + arm.charge * 0.04;
    }
  }

  private checkDodged(
    attacker: FighterState,
    defender: FighterState,
    attackerSide: ArmSide,
    arm: ArmState,
  ): boolean {
    if (defender.stunTimer > 0) return false;

    // Counter punches during defender's slow-mo have heavy lock-on
    if (
      arm.isCounter &&
      this.slowMo.active &&
      this.slowMo.reason === "just_dodge" &&
      this.slowMo.beneficiary === attacker.id
    ) {
      return Math.abs(defender.sway) > 0.92;
    }

    const spec = WEAPONS[arm.weaponId];
    const absSway = Math.abs(defender.sway);

    // Hook sweeps laterally from attacker's arm side:
    // Attacker's left arm comes from Defender's right (+1) -> toward Defender's left (-1).
    // Swaying INTO the hook's sweep side gets caught!
    if (spec.trajectory === "hook") {
      const hookIncomingSide: -1 | 1 = attackerSide === "left" ? 1 : -1;
      // Leaning away (same direction the hook came from or far opposite)
      if (Math.sign(defender.sway) === -hookIncomingSide) {
        // Leaning into the hook's follow-through is harder to dodge
        return absSway >= spec.dodgeThreshold + 0.24;
      }
      return absSway >= spec.dodgeThreshold - 0.04;
    }

    // Arm-targeted punches can be dodged easily by pulling that arm away
    if (arm.targetZone === "leftArm") {
      // Defender's leftArm is at sway -1; leaning right (+1) pulls it far away
      if (defender.sway > 0) return absSway >= spec.dodgeThreshold - 0.08;
      return absSway >= spec.dodgeThreshold + 0.12;
    }
    if (arm.targetZone === "rightArm") {
      if (defender.sway < 0) return absSway >= spec.dodgeThreshold - 0.08;
      return absSway >= spec.dodgeThreshold + 0.12;
    }

    return absSway >= spec.dodgeThreshold;
  }

  private regenerateEmergencyArms(fighter: FighterState): void {
    const emergencySpec = WEAPONS.fist;
    const halfHp = Math.round(emergencySpec.maxHp * 0.55);
    for (const side of ["left", "right"] as const) {
      const arm = this.getArm(fighter, side);
      arm.weaponId = "fist";
      arm.hp = halfHp;
      arm.maxHp = emergencySpec.maxHp;
      arm.broken = false;
      arm.phase = "idle";
      arm.phaseTimer = 0;
      arm.phaseDuration = 0;
      arm.charge = 0;
      arm.hasHit = false;
      arm.wasJustDodged = false;
      arm.isCounter = false;
      arm.guardActive = false;
    }
    fighter.bothArmsBrokenTimer = 0;
    fighter.activeArm = "right";
  }
}
