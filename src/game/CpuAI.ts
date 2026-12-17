import type {
  BattleSnapshot,
  PlayerInput,
  TargetZone,
} from "../../shared/types";

export type CpuDifficulty = "easy" | "normal" | "hard";

interface DifficultyParams {
  reactionChance: number;
  justDodgeChance: number;
  attackIntervalMin: number;
  attackIntervalMax: number;
  chargeMin: number;
  chargeMax: number;
  armTargetRatio: number;
}

const PARAMS: Record<CpuDifficulty, DifficultyParams> = {
  easy: {
    reactionChance: 0.25,
    justDodgeChance: 0.12,
    attackIntervalMin: 0.9,
    attackIntervalMax: 1.55,
    chargeMin: 0.2,
    chargeMax: 0.55,
    armTargetRatio: 0.35,
  },
  normal: {
    reactionChance: 0.52,
    justDodgeChance: 0.32,
    attackIntervalMin: 0.55,
    attackIntervalMax: 1.1,
    chargeMin: 0.3,
    chargeMax: 0.8,
    armTargetRatio: 0.52,
  },
  hard: {
    reactionChance: 0.78,
    justDodgeChance: 0.58,
    attackIntervalMin: 0.32,
    attackIntervalMax: 0.72,
    chargeMin: 0.4,
    chargeMax: 0.95,
    armTargetRatio: 0.62,
  },
};

export class CpuAI {
  private difficulty: CpuDifficulty;
  private state: "idle" | "charging" | "dodging" = "idle";
  private timer = 0.6;
  private targetCharge = 0.4;
  private targetZone: TargetZone = "head";
  private dodgeDir: -1 | 0 | 1 = 0;
  private releaseSeq = 0;
  private dodgeSeq = 0;
  private reactedToTick = -1;

  constructor(difficulty: CpuDifficulty = "normal") {
    this.difficulty = difficulty;
  }

  public setDifficulty(diff: CpuDifficulty): void {
    this.difficulty = diff;
    this.reset();
  }

  public reset(): void {
    this.state = "idle";
    this.timer = 0.45;
    this.dodgeDir = 0;
    this.reactedToTick = -1;
  }

  public update(dt: number, snapshot: BattleSnapshot): PlayerInput {
    const p = PARAMS[this.difficulty];
    const self = snapshot.fighters[1];
    const opp = snapshot.fighters[0];

    if (snapshot.phase !== "fighting") {
      return {
        holding: false,
        dragX: 0,
        aimZone: "head",
        releaseSeq: this.releaseSeq,
        dodgeSeq: this.dodgeSeq,
        dodgeDir: 0,
        preferredArm: null,
        clientTime: performance.now(),
      };
    }

    this.timer -= dt;

    // 1. Check if player is throwing a punch -> consider dodging!
    const incomingLeft = opp.leftArm.phase === "windup";
    const incomingRight = opp.rightArm.phase === "windup";
    if (
      (incomingLeft || incomingRight) &&
      this.state !== "dodging" &&
      snapshot.tick - this.reactedToTick > 25 &&
      self.stunTimer <= 0
    ) {
      const incomingArm = incomingLeft ? opp.leftArm : opp.rightArm;
      const remain = incomingArm.phaseDuration - incomingArm.phaseTimer;
      // Wait close to impact for Just Dodge on higher difficulties
      const triggerWindow =
        Math.random() < p.justDodgeChance ? 0.16 : 0.3;

      if (remain <= triggerWindow) {
        this.reactedToTick = snapshot.tick;
        if (Math.random() < p.reactionChance) {
          this.state = "dodging";
          this.dodgeDir = incomingLeft ? 1 : -1;
          if (Math.random() < 0.35) this.dodgeDir = (this.dodgeDir * -1) as -1 | 1;
          this.dodgeSeq += 1;
          this.timer = 0.32;
        }
      }
    }

    // 2. If CPU just scored a Just Dodge, immediately counterattack!
    if (
      self.justDodgeBuffTimer > 0 &&
      this.state !== "charging" &&
      (!self.leftArm.broken || !self.rightArm.broken)
    ) {
      this.state = "charging";
      this.targetZone = this.pickTargetZone(opp, p.armTargetRatio);
      this.targetCharge = 0.55;
      this.timer = 0.24;
    }

    // 3. State transitions
    let holding = false;
    let dragX = 0;

    if (this.state === "dodging") {
      dragX = this.dodgeDir * 0.92;
      if (this.timer <= 0) {
        this.state = "idle";
        this.timer = 0.16;
      }
    } else if (this.state === "charging") {
      holding = true;
      dragX =
        this.targetZone === "rightArm"
          ? -0.58
          : this.targetZone === "leftArm"
            ? 0.58
            : 0;

      const activeArm =
        self.activeArm === "left" ? self.leftArm : self.rightArm;
      if (activeArm.charge >= this.targetCharge || this.timer <= 0) {
        this.releaseSeq += 1;
        this.state = "idle";
        this.timer =
          p.attackIntervalMin +
          Math.random() * (p.attackIntervalMax - p.attackIntervalMin);
      }
    } else {
      // Idle -> wait briefly then charge next punch
      dragX = Math.sin(snapshot.elapsed * 2.2) * 0.18;
      if (this.timer <= 0 && (!self.leftArm.broken || !self.rightArm.broken)) {
        this.state = "charging";
        this.targetZone = this.pickTargetZone(opp, p.armTargetRatio);
        this.targetCharge =
          p.chargeMin + Math.random() * (p.chargeMax - p.chargeMin);
        this.timer = 0.85;
      }
    }

    return {
      holding,
      dragX,
      aimZone: this.targetZone,
      releaseSeq: this.releaseSeq,
      dodgeSeq: this.dodgeSeq,
      dodgeDir: this.dodgeDir,
      preferredArm: null,
      clientTime: performance.now(),
    };
  }

  private pickTargetZone(
    opp: BattleSnapshot["fighters"][0],
    armTargetRatio: number,
  ): TargetZone {
    if (opp.headHp <= 42 || (opp.leftArm.broken && opp.rightArm.broken)) {
      return "head";
    }
    if (Math.random() < armTargetRatio) {
      const intact: TargetZone[] = [];
      if (!opp.leftArm.broken) intact.push("leftArm");
      if (!opp.rightArm.broken) intact.push("rightArm");
      if (intact.length > 0) {
        return intact[Math.floor(Math.random() * intact.length)];
      }
    }
    return "head";
  }
}
