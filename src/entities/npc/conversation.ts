import type { NPCController } from "@/entities/npc/npc.js";
import type { BubbleChatSystem } from "@/ui/bubble-chat.js";
import { CrowdWorld } from "@/core/crowd.js";
import { requestAIDialogue } from "@/services/ai-dialogue.js";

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

export function initConversationManager(
  npcs: NPCController[],
  bubbleChat: BubbleChatSystem,
  onStandoff?: () => void,
  onGunshot?: (loserPos: { x: number; y: number; z: number }) => void,
  getEnv?: () => { timeOfDay: "day" | "sunset" | "night"; weather: "clear" | "rain" | "dust" }
): ConversationManager {
  let activeDialogue: ActiveDialogue | null = null;
  let checkTimer = 3.0;
  const pairCooldowns: Map<string, number> = new Map();
  let soloAmbientTimer = 12.0;
  let standoffTimer = 18.0;

  function getPairKey(a: NPCController, b: NPCController): string {
    return [a.id, b.id].sort().join("<->");
  }

  async function triggerPairConversation(npcA: NPCController, npcB: NPCController) {
    if (activeDialogue) return;

    const pairKey = getPairKey(npcA, npcB);
    pairCooldowns.set(pairKey, 30.0);

    npcA.faceTarget(npcB.getPosition(), 6.0);
    npcB.faceTarget(npcA.getPosition(), 6.0);

    npcA.pause(4.8);
    npcB.pause(4.8);

    const location = npcA.getCurrentActivity() || "Town Street";

    const lineA = await requestAIDialogue({
      speaker: npcA.name,
      listener: npcB.name,
      location,
      ...getEnv?.(),
    });

    bubbleChat.showBubble(npcA.id, npcA.name, lineA, () => npcA.getPosition(), 4.2);

    activeDialogue = {
      npcA,
      npcB,
      step: "A_SPEAKING",
      stepTimer: 4.4,
      lineA,
    };
  }

  async function triggerSoloAmbient(npc: NPCController) {
    if (activeDialogue || npc.isPaused()) return;

    const location = npc.getCurrentActivity() || "Wild West";
    const line = await requestAIDialogue({
      speaker: npc.name,
      location,
      ...getEnv?.(),
    });

    bubbleChat.showBubble(npc.id, npc.name, line, () => npc.getPosition(), 4.0);
  }

  function triggerStandoff(): { npcA: NPCController; npcB: NPCController } | null {
    const outdoor = npcs.filter(
      (n) => n.model?.root.visible && !n.isPaused() && n.getState() !== "INDOORS"
    );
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
    onStandoff?.();

    // Clear bystanders out of the duel lane (step back 5.5m away from standoff midpoint)
    const mid = a.getPosition().clone().add(b.getPosition()).multiplyScalar(0.5);
    const crowd = CrowdWorld.getInstance();
    for (let i = 0; i < outdoor.length; i++) {
      const o = outdoor[i]!;
      if (o.id === a.id || o.id === b.id) continue;
      const op = o.getPosition();
      const d = op.distanceTo(mid);
      if (d < 8.5 && d > 0.01) {
        const away = op.clone().sub(mid).setY(0).normalize().multiplyScalar(6.5).add(mid);
        crowd.setTarget(o.id, away);
      }
    }

    const lineA = "This town ain't big enough for the both of us.";
    bubbleChat.showBubble(a.id, a.name, lineA, () => a.getPosition(), 4.2);
    void requestAIDialogue({
      speaker: b.name,
      listener: a.name,
      location: "High Noon Standoff on Main Street",
      previousLine: lineA,
    }).then((replyB) => {
      setTimeout(() => {
        bubbleChat.showBubble(b.id, b.name, replyB, () => b.getPosition(), 3.2);
      }, 2400);
    });

    // Quick-draw aim at 4.7s, gunshot & knockdown at 5.2s
    setTimeout(() => {
      a.setStandoffPose("draw");
      b.setStandoffPose("draw");
    }, 4700);
    setTimeout(() => {
      const [winner, loser] = Math.random() < 0.5 ? [a, b] : [b, a];
      const lp = loser.getPosition();
      const shotDir = lp.clone().sub(winner.getPosition()).setY(0).normalize();
      // Offset blood pool backward along shotDir so it forms under the fallen torso instead of boots
      onGunshot?.({ x: lp.x + shotDir.x * 0.9, y: lp.y, z: lp.z + shotDir.z * 0.9 });
      loser.knockdown(6.5, shotDir);
      bubbleChat.showBubble(winner.id, winner.name, "Should've walked away, partner.", () => winner.getPosition(), 4.0);
      setTimeout(() => winner.setStandoffPose("none"), 1800);
    }, 5200);
    return { npcA: a, npcB: b };
  }

  function update(dt: number, isDayClear = false) {
    for (const [key, cd] of pairCooldowns.entries()) {
      const nextCd = cd - dt;
      if (nextCd <= 0) pairCooldowns.delete(key);
      else pairCooldowns.set(key, nextCd);
    }

    if (activeDialogue) {
      activeDialogue.stepTimer -= dt;

      if (activeDialogue.step === "A_SPEAKING" && activeDialogue.stepTimer <= 0) {
        const { npcA, npcB, lineA } = activeDialogue;
        activeDialogue.step = "B_SPEAKING";
        activeDialogue.stepTimer = 4.4;

        const location = npcB.getCurrentActivity() || "Town Street";
        requestAIDialogue({
          speaker: npcB.name,
          listener: npcA.name,
          location,
          previousLine: lineA,
          ...getEnv?.(),
        }).then((lineB) => {
          bubbleChat.showBubble(npcB.id, npcB.name, lineB, () => npcB.getPosition(), 4.2);
        });
      } else if (activeDialogue.step === "B_SPEAKING" && activeDialogue.stepTimer <= 0) {
        activeDialogue = null;
      }
    }

    checkTimer -= dt;
    if (checkTimer <= 0 && !activeDialogue) {
      checkTimer = 4.0;

      for (let i = 0; i < npcs.length; i++) {
        for (let j = i + 1; j < npcs.length; j++) {
          const a = npcs[i]!;
          const b = npcs[j]!;
          if (a.isPaused() || b.isPaused() || !a.model?.root.visible || !b.model?.root.visible) continue;

          // Ponytail: Only converse if at least one NPC is already resting at an activity (never freeze thoroughfare traffic)
          if (a.getState() !== "ACTIVITY" && b.getState() !== "ACTIVITY") continue;

          const dist = a.getPosition().distanceTo(b.getPosition());
          if (dist < 3.0) {
            const pairKey = getPairKey(a, b);
            if (!pairCooldowns.has(pairKey)) {
              triggerPairConversation(a, b);
              return;
            }
          }
        }
      }
    }

    soloAmbientTimer -= dt;
    if (soloAmbientTimer <= 0 && !activeDialogue) {
      soloAmbientTimer = 18.0 + Math.random() * 12.0;
      const eligible = npcs.filter((n) => n.getState() === "ACTIVITY" && !n.isPaused());
      if (eligible.length > 0) {
        const picked = eligible[Math.floor(Math.random() * eligible.length)]!;
        triggerSoloAmbient(picked);
      }
    }

    // High Noon Standoff: periodic tense face-off between two outdoor NPCs on clear days
    if (isDayClear && !activeDialogue) {
      standoffTimer -= dt;
      if (standoffTimer <= 0) {
        standoffTimer = 45 + Math.random() * 25;
        triggerStandoff();
      }
    }
  }

  return {
    update,
    triggerPairConversation,
    triggerStandoff,
  };
}
