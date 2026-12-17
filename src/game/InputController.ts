import type { ArmSide, PlayerInput, TargetZone } from "../../shared/types";

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class InputController {
  private element: HTMLElement;
  private enabled = false;

  private activePointerId: number | null = null;
  private startX = 0;
  private lastX = 0;
  private lastMoveTime = 0;

  private pointerHolding = false;
  private pointerDragX = 0;
  private keyLeft = false;
  private keyRight = false;
  private keyPunch = false;
  private preferredArm: ArmSide | null = null;

  private releaseSeq = 0;
  private dodgeSeq = 0;
  private dodgeDir: -1 | 0 | 1 = 0;
  private lastSnappedDir: -1 | 0 | 1 = 0;

  constructor(element: HTMLElement) {
    this.element = element;
    this.element.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.activePointerId = null;
      this.pointerHolding = false;
      this.pointerDragX = 0;
      this.keyLeft = false;
      this.keyRight = false;
      this.keyPunch = false;
      this.preferredArm = null;
      this.lastSnappedDir = 0;
    }
  }

  public getInput(): PlayerInput {
    const keyDrag = (this.keyRight ? 0.92 : 0) - (this.keyLeft ? 0.92 : 0);
    const dragX =
      Math.abs(this.pointerDragX) >= Math.abs(keyDrag)
        ? this.pointerDragX
        : keyDrag;

    // Screen left (-dragX) aims at opponent's rightArm (visually on your left)
    // Screen right (+dragX) aims at opponent's leftArm (visually on your right)
    let aimZone: TargetZone = "head";
    if (dragX < -0.36) {
      aimZone = "rightArm";
    } else if (dragX > 0.36) {
      aimZone = "leftArm";
    }

    return {
      holding: this.pointerHolding || this.keyPunch,
      dragX,
      aimZone,
      releaseSeq: this.releaseSeq,
      dodgeSeq: this.dodgeSeq,
      dodgeDir: this.dodgeDir,
      preferredArm: this.preferredArm,
      clientTime: performance.now(),
    };
  }

  private triggerDodge(dir: -1 | 1): void {
    this.dodgeSeq += 1;
    this.dodgeDir = dir;
    this.lastSnappedDir = dir;
  }

  private onPointerDown = (ev: PointerEvent): void => {
    if (!this.enabled) return;
    // Ignore clicks on UI buttons layered on top
    if ((ev.target as HTMLElement)?.closest("button, input, select, .ui-interactive")) {
      return;
    }
    if (this.activePointerId !== null) return;

    this.activePointerId = ev.pointerId;
    this.startX = ev.clientX;
    this.lastX = ev.clientX;
    this.lastMoveTime = performance.now();
    this.pointerHolding = true;
    this.pointerDragX = 0;
    this.lastSnappedDir = 0;

    // Right click on desktop optionally selects right arm, left click alternates normally
    if (ev.button === 2) {
      this.preferredArm = "right";
    } else {
      this.preferredArm = null;
    }
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (!this.enabled || ev.pointerId !== this.activePointerId) return;

    const now = performance.now();
    const dt = Math.max(1, now - this.lastMoveTime);
    const dx = ev.clientX - this.lastX;
    const velocityPxPerSec = (dx / dt) * 1000;

    const dragSpan = Math.min(window.innerWidth * 0.24, 150);
    const nextDrag = clamp((ev.clientX - this.startX) / Math.max(60, dragSpan), -1, 1);
    this.pointerDragX = nextDrag;

    // Trigger crisp dodge impulse on fast flick OR crossing dodge threshold
    if (Math.abs(velocityPxPerSec) > 520 && Math.abs(nextDrag) > 0.26) {
      const dir: -1 | 1 = velocityPxPerSec > 0 ? 1 : -1;
      if (this.lastSnappedDir !== dir) {
        this.triggerDodge(dir);
      }
    } else if (Math.abs(nextDrag) >= 0.44) {
      const dir: -1 | 1 = nextDrag > 0 ? 1 : -1;
      if (this.lastSnappedDir !== dir) {
        this.triggerDodge(dir);
      }
    } else if (Math.abs(nextDrag) < 0.18) {
      this.lastSnappedDir = 0;
    }

    this.lastX = ev.clientX;
    this.lastMoveTime = now;
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.enabled || ev.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    if (this.pointerHolding) {
      this.pointerHolding = false;
      this.releaseSeq += 1;
    }
    this.pointerDragX = 0;
    this.lastSnappedDir = 0;
  };

  private onPointerCancel = (ev: PointerEvent): void => {
    if (ev.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    this.pointerHolding = false;
    this.pointerDragX = 0;
    this.lastSnappedDir = 0;
  };

  private onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.enabled) return;
    if ((ev.target as HTMLElement)?.tagName === "INPUT") return;

    if (ev.code === "KeyA" || ev.code === "ArrowLeft") {
      if (!this.keyLeft) {
        this.keyLeft = true;
        this.triggerDodge(-1);
      }
    } else if (ev.code === "KeyD" || ev.code === "ArrowRight") {
      if (!this.keyRight) {
        this.keyRight = true;
        this.triggerDodge(1);
      }
    } else if (ev.code === "Space" || ev.code === "KeyJ") {
      ev.preventDefault();
      this.keyPunch = true;
    } else if (ev.code === "KeyQ") {
      this.preferredArm = "left";
    } else if (ev.code === "KeyE") {
      this.preferredArm = "right";
    }
  };

  private onKeyUp = (ev: KeyboardEvent): void => {
    if (ev.code === "KeyA" || ev.code === "ArrowLeft") {
      this.keyLeft = false;
    } else if (ev.code === "KeyD" || ev.code === "ArrowRight") {
      this.keyRight = false;
    } else if (ev.code === "Space" || ev.code === "KeyJ") {
      if (this.keyPunch && this.enabled) {
        this.keyPunch = false;
        this.releaseSeq += 1;
      } else {
        this.keyPunch = false;
      }
    }
  };

  public dispose(): void {
    this.element.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }
}
