export type ArmSide = "left" | "right";
export type TargetZone = "leftArm" | "head" | "rightArm";
export type WeaponId = "fist" | "hook" | "hammer" | "sword" | "shield" | "spring";
export type ColorThemeId =
  | "crimson"
  | "cobalt"
  | "gold"
  | "cyber"
  | "obsidian"
  | "sakura";

export interface RobotLoadout {
  name: string;
  leftWeapon: WeaponId;
  rightWeapon: WeaponId;
  theme: ColorThemeId;
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  description: string;
  maxHp: number;
  baseDamage: number;
  maxChargeDamage: number;
  armDamageMultiplier: number;
  windupDuration: number;
  activeDuration: number;
  recoverDuration: number;
  chargeTime: number;
  dodgeThreshold: number;
  guardReduction: number;
  guardBreaker: boolean;
  trajectory: "straight" | "hook" | "overhead" | "slash" | "spring";
  reach: number;
  accentColor: number;
}

export interface ColorThemeSpec {
  id: ColorThemeId;
  name: string;
  primary: number;
  secondary: number;
  accent: number;
  visor: number;
  cssHex: string;
}

export type ArmPhase =
  | "idle"
  | "charging"
  | "windup"
  | "active"
  | "recover"
  | "broken";

export interface ArmState {
  weaponId: WeaponId;
  hp: number;
  maxHp: number;
  broken: boolean;
  phase: ArmPhase;
  phaseTimer: number;
  phaseDuration: number;
  charge: number;
  targetZone: TargetZone;
  hasHit: boolean;
  wasJustDodged: boolean;
  isCounter: boolean;
  guardActive: boolean;
}

export interface FighterState {
  id: 0 | 1;
  loadout: RobotLoadout;
  headHp: number;
  maxHeadHp: number;
  /** Local fighter sway: -1 = fighter's own left, +1 = fighter's own right */
  sway: number;
  swayVelocity: number;
  dodgeTimer: number;
  dodgeDirection: -1 | 0 | 1;
  activeArm: ArmSide;
  leftArm: ArmState;
  rightArm: ArmState;
  hitFlash: number;
  stunTimer: number;
  bothArmsBrokenTimer: number;
  justDodgeBuffTimer: number;
  comboCount: number;
  lastReleaseSeq: number;
  lastDodgeSeq: number;
}

export interface PlayerInput {
  holding: boolean;
  /** Normalized drag: -1 = screen left, +1 = screen right */
  dragX: number;
  /** Target zone on opponent's body */
  aimZone: TargetZone;
  /** Incremented whenever player releases pointer to throw punch */
  releaseSeq: number;
  /** Incremented whenever player snaps a quick sway dodge */
  dodgeSeq: number;
  dodgeDir: -1 | 0 | 1;
  /** Optional explicit arm override */
  preferredArm: ArmSide | null;
  clientTime: number;
}

export type MatchPhase = "countdown" | "fighting" | "ko_slowmo" | "finished";

export interface SlowMoState {
  active: boolean;
  reason: "none" | "just_dodge" | "ko" | "arm_break";
  /** 0 or 1 moves fast during just_dodge; -1 means symmetric slow-mo */
  beneficiary: 0 | 1 | -1;
  timeScale: number;
  remaining: number;
}

export type BattleEvent =
  | {
      type: "punch_launch";
      attacker: 0 | 1;
      arm: ArmSide;
      weaponId: WeaponId;
      target: TargetZone;
      charge: number;
      isCounter: boolean;
    }
  | {
      type: "hit";
      attacker: 0 | 1;
      defender: 0 | 1;
      arm: ArmSide;
      target: TargetZone;
      damage: number;
      blocked: boolean;
      isCounter: boolean;
      weaponId: WeaponId;
      remainingHp: number;
    }
  | {
      type: "just_dodge";
      dodger: 0 | 1;
      attacker: 0 | 1;
      attackerArm: ArmSide;
      dodgeDir: -1 | 1;
    }
  | {
      type: "whiff";
      attacker: 0 | 1;
      arm: ArmSide;
    }
  | {
      type: "arm_break";
      victim: 0 | 1;
      brokenArm: ArmSide;
      bothBroken: boolean;
    }
  | {
      type: "arm_regen";
      fighter: 0 | 1;
    }
  | {
      type: "ko";
      winner: 0 | 1;
      loser: 0 | 1;
      finishingArm: ArmSide;
      finishingWeapon: WeaponId;
    };

export interface BattleSnapshot {
  tick: number;
  phase: MatchPhase;
  countdown: number;
  elapsed: number;
  winner: 0 | 1 | -1;
  hitStop: number;
  slowMo: SlowMoState;
  fighters: [FighterState, FighterState];
}
