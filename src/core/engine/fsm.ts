/**
 * Reusable generic Finite State Machine for vehicles, AI, and world systems.
 */

export class StateMachine<TState extends string> {
  private current: TState;
  private elapsed = 0;

  constructor(
    initial: TState,
    private readonly onEnter?: Partial<Record<TState, (prev: TState) => void>>
  ) {
    this.current = initial;
  }

  public get state(): TState {
    return this.current;
  }

  public get timeInState(): number {
    return this.elapsed;
  }

  public tick(dt: number): void {
    this.elapsed += dt;
  }

  public transition(next: TState): void {
    if (next === this.current) return;
    const prev = this.current;
    this.current = next;
    this.elapsed = 0;
    this.onEnter?.[next]?.(prev);
  }
}
