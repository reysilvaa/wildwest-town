export interface AppCommands {
  toggleRideHorse?: () => void;
  isRidingHorse?: () => boolean;
  toggleBuildMode?: () => void;
  togglePhotoMode?: () => void;
}

export class CommandRegistry {
  private static instance: CommandRegistry | null = null;
  private readonly commands: AppCommands = {};

  public static getInstance(): CommandRegistry {
    if (!CommandRegistry.instance) CommandRegistry.instance = new CommandRegistry();
    return CommandRegistry.instance;
  }

  public register(cmds: Partial<AppCommands>): void {
    Object.assign(this.commands, cmds);
  }

  public get all(): Readonly<AppCommands> {
    return this.commands;
  }
}

export const registerCommands = (cmds: Partial<AppCommands>): void => CommandRegistry.getInstance().register(cmds);
export const getCommands = (): Readonly<AppCommands> => CommandRegistry.getInstance().all;
