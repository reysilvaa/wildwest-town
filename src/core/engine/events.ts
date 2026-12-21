/**
 * Lightweight typed Event Bus for decoupled communication between world systems.
 */

import type { VehicleKind } from "@/core/types/vehicle.js";

interface WorldEventMap {
  "shot:fired": { pos?: { x: number; y: number; z: number } };
  "vehicle:arrived": { vehicle: VehicleKind; pos: { x: number; y: number; z: number } };
}

type Listener<T> = (payload: T) => void;

class TypedEventBus {
  private readonly listeners = new Map<string, Set<Listener<never>>>();

  public on<K extends keyof WorldEventMap>(event: K, fn: Listener<WorldEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    // SAFETY: Event key K guarantees listener receives WorldEventMap[K] at emit time.
    set.add(fn as Listener<never>);
    return () => {
      set?.delete(fn as Listener<never>);
    };
  }

  public emit<K extends keyof WorldEventMap>(event: K, payload: WorldEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      // SAFETY: Listeners registered under K expect WorldEventMap[K].
      (fn as Listener<WorldEventMap[K]>)(payload);
    }
  }
}

export const worldEvents = new TypedEventBus();
