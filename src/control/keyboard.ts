export const activeKeys = new Set<string>();

export function isTypingTarget(el: EventTarget | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

window.addEventListener("keydown", (e) => {
  if (isTypingTarget(e.target)) return;
  activeKeys.add(e.code);
  activeKeys.add(e.key.toLowerCase());
});

window.addEventListener("focusin", (e) => {
  if (isTypingTarget(e.target)) activeKeys.clear();
});

window.addEventListener("blur", () => activeKeys.clear());

window.addEventListener("keyup", (e) => {
  activeKeys.delete(e.code);
  activeKeys.delete(e.key.toLowerCase());
});

export function isPressed(...keys: string[]): boolean {
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k && activeKeys.has(k)) return true;
  }
  return false;
}
