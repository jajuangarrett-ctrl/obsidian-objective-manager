type FileBrowserGesture = Pick<MouseEvent, "altKey" | "shiftKey">;

interface ObjectiveFileActions {
  browseTaskFiles(id: string): void;
  showTaskFileLocationInFileFocus(id: string): void | Promise<void>;
}

/** Consistent shortcut across dashboard, standalone cards, and the app view. */
export function openObjectiveFilesFromGesture(
  actions: ObjectiveFileActions, id: string, event?: FileBrowserGesture
): void | Promise<void> {
  return event?.altKey && event.shiftKey
    ? actions.showTaskFileLocationInFileFocus(id)
    : actions.browseTaskFiles(id);
}

export const objectiveFileShortcutHint = "Browse objective files. Shift–Option (Shift–Alt) click reveals the folder in File Focus.";

interface PluginRegistry {
  getPlugin?: (id: string) => unknown;
}

interface FolderNavigator {
  revealFolderPath: (path: string) => Promise<void> | void;
}

/** Mobile can use Duo; desktop retains its original File Focus integration. */
export async function revealInFileFocus(
  registry: PluginRegistry | undefined,
  resolveFolderPath: () => Promise<string>,
  isMobile: boolean
): Promise<string | null> {
  const candidates = isMobile
    ? [["fjg-file-focus-duo", "FJG File Focus Duo"], ["fjg-file-focus", "FJG File Focus"]]
    : [["fjg-file-focus", "FJG File Focus"]];
  for (const [id, name] of candidates) {
    const plugin = registry?.getPlugin?.(id) as Partial<FolderNavigator> | undefined;
    if (typeof plugin?.revealFolderPath !== "function") continue;
    const path = await resolveFolderPath();
    await plugin.revealFolderPath(path);
    return name;
  }
  // Do not create an attachments folder if no compatible navigator is enabled.
  return null;
}
