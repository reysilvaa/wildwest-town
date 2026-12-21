const API_URL = import.meta.env.VITE_AI_API_URL || "https://api.rdhx.tech/v1/chat/completions";
const MODELS_URL = import.meta.env.VITE_AI_MODELS_URL || "https://api.rdhx.tech/v1/models";
const API_KEY = import.meta.env.VITE_AI_API_KEY || "";
const FALLBACK_MODEL = "glm-5.3-flash";
const REQUEST_TIMEOUT_MS = 18000;

export interface DialogueRequest {
  speaker: string;
  listener?: string;
  location?: string;
  previousLine?: string;
  timeOfDay?: "day" | "sunset" | "night";
  weather?: "clear" | "rain" | "dust";
}

const FALLBACK_CONVERSATIONS: Record<string, string[]> = {
  greetings_start: [
    "Howdy partner, dry wind blowing off the ridge today.",
    "Good to see you on your feet, friend.",
    "Dust never settles in this town, does it?",
    "Keep your wits sharp, friend. Strange folks around.",
    "Morning. Train brought in a fresh batch of rumors.",
    "Sun's already high enough to bake a biscuit.",
    "Reckon we'll see any rain before sunset?",
  ],
  greetings_reply: [
    "Reckon so. Rain ain't coming till harvest time.",
    "Just another day dodging rattlesnakes and trouble.",
    "Aye, but at least the saloon whiskey stays cold.",
    "Sheriff's got his eyes peeled, so tread light.",
    "Always rumors in these hills, partner. Few hold water.",
    "Could be worse—could be caught out in the canyon.",
    "Ain't no rest for the wicked out here.",
  ],
  saloon_start: [
    "Pour me something strong before the law comes looking.",
    "Bartender says cards have been running cold all night.",
    "A shot of rye is the only honest thing left in town.",
  ],
  saloon_reply: [
    "Liquor won't fix your debts, partner, but drink up.",
    "Gamblers out front took two greenhorns for all they had.",
    "Careful what you drink—water's cleaner than the rye.",
  ],
  sheriff_start: [
    "Sheriff's got his hand on his revolver today.",
    "Hear that whistle? Bounty hunters rode in from the south.",
    "Town's quiet... quiet as a graveyard before a storm.",
  ],
  sheriff_reply: [
    "Let 'em ride. As long as they don't draw here.",
    "Bounty hunters only mean trouble for everybody.",
    "Quiet suits me fine. I'm too old for shootouts.",
  ],
  bank_start: [
    "Vault wagon rolled in under heavy guard this morning.",
    "Banker looks nervous every time the wind slams the shutter.",
  ],
  bank_reply: [
    "With all that gold inside, I'd sleep with a shotgun too.",
    "Let him sweat. Money breeds misery out west.",
  ],
  solo_ambient: [
    "Sure could use a canteen of fresh spring water...",
    "Reckon I oughta check the horses before dusk...",
    "Nothing like the desert breeze to clear a man's head.",
    "Hope that tumbleweed ain't the only traveler today.",
    "Quiet day on the frontier. The way it oughta be.",
    "Boot leather's wearing thin... need a cobbler soon.",
  ],
};

class AIDialogueService {
  private static instance: AIDialogueService | null = null;
  private cachedModelsPromise: Promise<string[]> | null = null;
  private modelCursor = 0;
  private readonly npcMemory = new Map<string, string[]>();

  public static getInstance(): AIDialogueService {
    if (!AIDialogueService.instance) AIDialogueService.instance = new AIDialogueService();
    return AIDialogueService.instance;
  }

  private remember(speaker: string, line: string): void {
    const list = this.npcMemory.get(speaker) ?? [];
    list.push(line);
    if (list.length > 3) list.shift();
    this.npcMemory.set(speaker, list);
  }

  private pick(list: readonly string[]): string {
    return list[Math.floor(Math.random() * list.length)] ?? list[0] ?? "";
  }

  private getAvailableModels(): Promise<string[]> {
    if (this.cachedModelsPromise) return this.cachedModelsPromise;
    this.cachedModelsPromise = (async () => {
      if (!API_KEY) return [FALLBACK_MODEL];
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const res = await fetch(MODELS_URL, {
          headers: { Authorization: `Bearer ${API_KEY}` },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (!res.ok) return [FALLBACK_MODEL];
        const json = (await res.json()) as { data?: Array<{ id?: string }> };
        const ids = (json.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
        if (ids.length === 0) return [FALLBACK_MODEL];
        ids.sort((a, b) => Number(/flash|mini|fast|lite/i.test(b)) - Number(/flash|mini|fast|lite/i.test(a)));
        return ids;
      } catch {
        clearTimeout(timeoutId);
        return [FALLBACK_MODEL];
      }
    })();
    return this.cachedModelsPromise;
  }

  private getFallbackDialogue(request: DialogueRequest): string {
    const { location = "", previousLine } = request;
    const locLower = location.toLowerCase();
    if (previousLine) {
      if (/howdy|hello|hi\b|halo|hai|hey\b|morning|pagi|malam/i.test(previousLine)) {
        return "Howdy, stranger! Welcome to our frontier town.";
      }
      if (locLower.includes("saloon")) return this.pick(FALLBACK_CONVERSATIONS["saloon_reply"]!);
      if (locLower.includes("sheriff")) return this.pick(FALLBACK_CONVERSATIONS["sheriff_reply"]!);
      if (locLower.includes("bank")) return this.pick(FALLBACK_CONVERSATIONS["bank_reply"]!);
      return this.pick(FALLBACK_CONVERSATIONS["greetings_reply"]!);
    }
    if (locLower.includes("saloon")) return this.pick(FALLBACK_CONVERSATIONS["saloon_start"]!);
    if (locLower.includes("sheriff")) return this.pick(FALLBACK_CONVERSATIONS["sheriff_start"]!);
    if (locLower.includes("bank")) return this.pick(FALLBACK_CONVERSATIONS["bank_start"]!);
    if (!request.listener) return this.pick(FALLBACK_CONVERSATIONS["solo_ambient"]!);
    return this.pick(FALLBACK_CONVERSATIONS["greetings_start"]!);
  }

  public async request(request: DialogueRequest): Promise<string> {
    const { speaker, listener, location = "Frontier Town", previousLine, timeOfDay = "day", weather = "clear" } = request;
    const envContext = `Time: ${timeOfDay}, weather: ${weather === "dust" ? "sandstorm" : weather}.`;
    const past = this.npcMemory.get(speaker);
    const memoryHint = past?.length ? ` Recent: ${past.slice(-2).join(" | ")}.` : "";

    let prompt = "";
    if (listener === "Stranger" && previousLine) {
      prompt = `You are ${speaker}, a resident in an 1885 Wild West town near ${location}. ${envContext}${memoryHint} A visitor said: "${previousLine}". Reply in character in ONE short natural sentence (max 16 words) using the EXACT same language as the visitor's message (English for English, casual natural Indonesian without awkward literal slang if Indonesian). Plain text only, no quotes or emojis.`;
    } else if (listener && previousLine) {
      prompt = `You are ${speaker}, a resident in a 19th-century Wild West town (1885). ${envContext}${memoryHint} ${listener} just said to you: "${previousLine}". Reply in ONE short, natural sentence (max 10 words) in authentic frontier dialect. Do not use quotes, emojis, or stage directions.`;
    } else if (listener) {
      prompt = `You are ${speaker}, a resident in a 19th-century Wild West town (1885). ${envContext} You meet ${listener} near the ${location}. Say ONE short opening line (max 10 words) in authentic frontier cowboy dialect. Do not use quotes, emojis, or stage directions.`;
    } else {
      prompt = `You are ${speaker}, resting near the ${location} in an 1885 frontier town. ${envContext} Speak ONE short ambient thought or mutter (max 8 words) to yourself. Do not use quotes, emojis, or stage directions.`;
    }

    const model = this.modelCursor === 0 ? FALLBACK_MODEL : ((await this.getAvailableModels())[this.modelCursor % (await this.getAvailableModels()).length] ?? FALLBACK_MODEL);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content: "1885 Wild West NPC. Reply in ONE short rugged sentence (<=12 words), plain text, no quotes/emojis.",
            },
            { role: "user", content: prompt },
          ],
          reasoning_effort: "low",
          max_tokens: 220,
          temperature: 0.75,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        this.modelCursor++;
        console.warn(`[AI Dialogue] HTTP ${res.status} (${model}, hasKey=${Boolean(API_KEY)})`);
        const fallback = this.getFallbackDialogue(request);
        this.remember(speaker, fallback);
        return fallback;
      }

      // SAFETY: Response is parsed from OpenAI-compatible JSON schema
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const cleaned = data.choices?.[0]?.message?.content
        ?.trim()
        .replace(/\n\s*-\s*Free AI access[\s\S]*/i, "")
        .replace(/^["']|["']$/g, "")
        .replace(/\n[\s\S]*/g, "")
        .trim();

      if (!cleaned) console.warn(`[AI Dialogue] Empty content from ${model}`, data.choices?.[0]?.message);
      const finalLine = cleaned && cleaned.length > 0 ? cleaned.slice(0, 160) : this.getFallbackDialogue(request);
      this.remember(speaker, finalLine);
      return finalLine;
    } catch (err) {
      clearTimeout(timeoutId);
      console.warn("[AI Dialogue] Request failed:", err);
      const fallback = this.getFallbackDialogue(request);
      this.remember(speaker, fallback);
      return fallback;
    }
  }
}

export const requestAIDialogue = (request: DialogueRequest): Promise<string> =>
  AIDialogueService.getInstance().request(request);
