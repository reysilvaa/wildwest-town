import type * as THREE from "three";
import type { NPCController } from "@/entities/npc/npc.js";
import { CrowdWorld } from "@/core/physics/crowd.js";
import { BaseWorldSystem } from "@/core/engine/system.js";
import type { TimeOfDay, WeatherCondition } from "@/core/types/world.js";

export interface BubbleChatSink {
  showBubble: (id: string, speaker: string, text: string, getPosition: () => THREE.Vector3, duration?: number) => void;
}

export type DialogueRequester = (params: {
  speaker: string;
  listener?: string;
  location: string;
  previousLine?: string;
  timeOfDay?: TimeOfDay;
  weather?: WeatherCondition;
}) => Promise<string>;

export interface ConversationManager {
  update: (dt: number, isDayClear?: boolean) => void;
  triggerPairConversation: (npcA: NPCController, npcB: NPCController) => Promise<void>;
  triggerStandoff: () => { npcA: NPCController; npcB: NPCController } | null;
}

interface ActiveDialogue {
  npcA: NPCController;
  npcB: NPCController;
  step: "A_SPEAKING" | "B_SPEAKING" | "FINISHED";
  stepTimer: number;
  lineA: string;
}

class ConversationSystem extends BaseWorldSystem implements ConversationManager {
  private activeDialogue: ActiveDialogue | null = null;
  private checkTimer = 3.0;
  private readonly pairCooldowns = new Map<string, number>();
  private soloAmbientTimer = 12.0;
  private standoffTimer = 18.0;

  constructor(
    private readonly npcs: NPCController[],
    private readonly bubbleChat: BubbleChatSink,
    private readonly onStandoff?: () => void,
    private readonly onGunshot?: (loserPos: { x: number; y: number; z: number }) => void,
    private readonly getEnv?: () => { timeOfDay: "day" | "sunset" | "night"; weather: "clear" | "rain" | "dust" },
    private readonly askDialogue?: DialogueRequester
  ) {
    super();
  }

  private getPairKey(a: NPCController, b: NPCController): string {
    return [a.id, b.id].sort().join("<->");
  }

  public async triggerPairConversation(npcA: NPCController, npcB: NPCController): Promise<void> {
    if (this.activeDialogue) return;
    this.pairCooldowns.set(this.getPairKey(npcA, npcB), 30.0);

    npcA.faceTarget(npcB.getPosition(), 6.0);
    npcB.faceTarget(npcA.getPosition(), 6.0);
    npcA.pause(4.8);
    npcB.pause(4.8);

    const lineA =
      (await this.askDialogue?.({
        speaker: npcA.name,
        listener: npcB.name,
        location: npcA.getCurrentActivity() || "Town Street",
        ...this.getEnv?.(),
      })) ?? "";
    this.bubbleChat.showBubble(npcA.id, npcA.name, lineA, () => npcA.getPosition(), 4.2);
    this.activeDialogue = { npcA, npcB, step: "A_SPEAKING", stepTimer: 4.4, lineA };
  }

  private async triggerSoloAmbient(npc: NPCController): Promise<void> {
    if (this.activeDialogue || npc.isPaused()) return;
    const line =
      (await this.askDialogue?.({
        speaker: npc.name,
        location: npc.getCurrentActivity() || "Wild West",
        ...this.getEnv?.(),
      })) ?? "";
    this.bubbleChat.showBubble(npc.id, npc.name, line, () => npc.getPosition(), 4.0);
  }

  public triggerStandoff(): { npcA: NPCController; npcB: NPCController } | null {
    const outdoor = this.npcs.filter((n) => n.model?.root.visible && !n.isPaused() && n.getState() !== "INDOORS");
    let pair: [NPCController, NPCController] | null = null;
    for (let i = 0; i < outdoor.length && !pair; i++) {
      const a = outdoor[i]!;
      const b = outdoor.find((o, k) => k > i && a.getPosition().distanceTo(o.getPosition()) < 18);
      if (b) pair = [a, b];
    }
    if (!pair && outdoor.length >= 2) pair = [outdoor[0]!, outdoor[1]!];
    if (!pair) return null;

    const [a, b] = pair;
    a.faceTarget(b.getPosition(), 8.5);
    b.faceTarget(a.getPosition(), 8.5);
    a.pause(8.5);
    b.pause(8.5);
    a.setStandoffPose("ready");
    b.setStandoffPose("ready");
    this.onStandoff?.();

    const mid = a.getPosition().clone().add(b.getPosition()).multiplyScalar(0.5);
    const crowd = CrowdWorld.getInstance();
    for (let i = 0; i < outdoor.length; i++) {
      const o = outdoor[i]!;
      if (o.id === a.id || o.id === b.id) continue;
      const op = o.getPosition();
      const d = op.distanceTo(mid);
      if (d < 8.5 && d > 0.01) {
        crowd.setTarget(o.id, op.clone().sub(mid).setY(0).normalize().multiplyScalar(6.5).add(mid));
      }
    }

    const lineA = "This town ain't big enough for the both of us.";
    this.bubbleChat.showBubble(a.id, a.name, lineA, () => a.getPosition(), 4.2);
    void this.askDialogue?.({
      speaker: b.name,
      listener: a.name,
      location: "High Noon Standoff on Main Street",
      previousLine: lineA,
    }).then((replyB) => {
      setTimeout(() => this.bubbleChat.showBubble(b.id, b.name, replyB, () => b.getPosition(), 3.2), 2400);
    });

    setTimeout(() => { a.setStandoffPose("draw"); b.setStandoffPose("draw"); }, 4700);
    setTimeout(() => {
      const [winner, loser] = Math.random() < 0.5 ? [a, b] : [b, a];
      const lp = loser.getPosition();
      const shotDir = lp.clone().sub(winner.getPosition()).setY(0).normalize();
      this.onGunshot?.({ x: lp.x + shotDir.x * 0.9, y: lp.y, z: lp.z + shotDir.z * 0.9 });
      loser.knockdown(6.5, shotDir);
      this.bubbleChat.showBubble(winner.id, winner.name, "Should've walked away, partner.", () => winner.getPosition(), 4.0);
      setTimeout(() => winner.setStandoffPose("none"), 1800);
    }, 5200);
    return { npcA: a, npcB: b };
  }

  public update(dt: number, isDayClear = false): void {
    for (const [key, cd] of this.pairCooldowns.entries()) {
      const nextCd = cd - dt;
      if (nextCd <= 0) this.pairCooldowns.delete(key);
      else this.pairCooldowns.set(key, nextCd);
    }

    if (this.activeDialogue) {
      this.activeDialogue.stepTimer -= dt;
      if (this.activeDialogue.step === "A_SPEAKING" && this.activeDialogue.stepTimer <= 0) {
        const { npcA, npcB, lineA } = this.activeDialogue;
        this.activeDialogue.step = "B_SPEAKING";
        this.activeDialogue.stepTimer = 4.4;
        this.askDialogue?.({
          speaker: npcB.name,
          listener: npcA.name,
          location: npcB.getCurrentActivity() || "Town Street",
          previousLine: lineA,
          ...this.getEnv?.(),
        }).then((lineB) => this.bubbleChat.showBubble(npcB.id, npcB.name, lineB, () => npcB.getPosition(), 4.2));
      } else if (this.activeDialogue.step === "B_SPEAKING" && this.activeDialogue.stepTimer <= 0) {
        this.activeDialogue = null;
      }
    }

    this.checkTimer -= dt;
    if (this.checkTimer <= 0 && !this.activeDialogue) {
      this.checkTimer = 4.0;
      for (let i = 0; i < this.npcs.length; i++) {
        for (let j = i + 1; j < this.npcs.length; j++) {
          const a = this.npcs[i]!, b = this.npcs[j]!;
          if (a.isPaused() || b.isPaused() || !a.model?.root.visible || !b.model?.root.visible) continue;
          if (a.getState() !== "ACTIVITY" && b.getState() !== "ACTIVITY") continue;
          if (a.getPosition().distanceTo(b.getPosition()) < 3.0 && !this.pairCooldowns.has(this.getPairKey(a, b))) {
            void this.triggerPairConversation(a, b);
            return;
          }
        }
      }
    }

    this.soloAmbientTimer -= dt;
    if (this.soloAmbientTimer <= 0 && !this.activeDialogue) {
      this.soloAmbientTimer = 18.0 + Math.random() * 12.0;
      const eligible = this.npcs.filter((n) => n.getState() === "ACTIVITY" && !n.isPaused());
      if (eligible.length > 0) void this.triggerSoloAmbient(eligible[Math.floor(Math.random() * eligible.length)]!);
    }

    if (isDayClear && !this.activeDialogue) {
      this.standoffTimer -= dt;
      if (this.standoffTimer <= 0) {
        this.standoffTimer = 45 + Math.random() * 25;
        this.triggerStandoff();
      }
    }
  }
}

export const initConversationManager = (
  npcs: NPCController[],
  bubbleChat: BubbleChatSink,
  onStandoff?: () => void,
  onGunshot?: (loserPos: { x: number; y: number; z: number }) => void,
  getEnv?: () => { timeOfDay: "day" | "sunset" | "night"; weather: "clear" | "rain" | "dust" },
  askDialogue?: DialogueRequester
): ConversationManager => new ConversationSystem(npcs, bubbleChat, onStandoff, onGunshot, getEnv, askDialogue);
