import type { NPCController } from "@/entities/npc/npc.js";
import type { BubbleChatSystem } from "@/ui/bubble-chat.js";
import { requestAIDialogue } from "@/services/ai-dialogue.js";

export interface ConversationManager {
  update: (dt: number, isDayClear?: boolean) => void;
  triggerPairConversation: (npcA: NPCController, npcB: NPCController) => Promise<void>;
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
  bubbleChat: BubbleChatSystem
): ConversationManager {
  let activeDialogue: ActiveDialogue | null = null;
  let checkTimer = 3.0;
  const pairCooldowns: Map<string, number> = new Map();
  let soloAmbientTimer = 12.0;
  let standoffTimer = 38.0;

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
    });

    bubbleChat.showBubble(npc.id, npc.name, line, () => npc.getPosition(), 4.0);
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

    // High Noon Standoff: periodic tense face-off between two center-town NPCs on clear days
    if (isDayClear && !activeDialogue) {
      standoffTimer -= dt;
      if (standoffTimer <= 0) {
        standoffTimer = 55 + Math.random() * 30;
        const centerOutdoor = npcs.filter(
          (n) => n.getZone() === "center" && n.model?.root.visible && !n.isPaused() && n.getState() !== "INDOORS"
        );
        for (let i = 0; i < centerOutdoor.length; i++) {
          const a = centerOutdoor[i]!;
          const b = centerOutdoor.find((o, k) => k > i && a.getPosition().distanceTo(o.getPosition()) < 9);
          if (b) {
            a.faceTarget(b.getPosition(), 6.5);
            b.faceTarget(a.getPosition(), 6.5);
            a.pause(6.2);
            b.pause(6.2);
            void requestAIDialogue({
              speaker: a.name,
              listener: b.name,
              location: "High Noon Standoff on Main Street",
              previousLine: "This town ain't big enough for the both of us.",
            }).then((line) => {
              bubbleChat.showBubble(a.id, a.name, line, () => a.getPosition(), 4.5);
            });
            break;
          }
        }
      }
    }
  }

  return {
    update,
    triggerPairConversation,
  };
}
