/**
 * Base lifecycle contract for all world simulation systems ticked in the main loop.
 */
export abstract class BaseWorldSystem {
  public abstract update(dt: number, ...args: unknown[]): void;
  public dispose(): void {}
}
