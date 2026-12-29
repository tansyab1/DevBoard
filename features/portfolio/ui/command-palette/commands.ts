import type { ComponentType } from "react";

/** An entry of "Actions". It runs after the palette has closed and the focus is back. */
export interface PaletteAction {
  readonly id: string;
  readonly label: string;
  readonly Icon: ComponentType;
  readonly run: () => void;
}

/** An entry of "Go to". */
export interface PalettePage {
  readonly id: string;
  readonly label: string;
  readonly Icon: ComponentType;
  readonly href: string;
}

/** What both forms of the palette show: the one that searches, and the plain one without its part. */
export interface PaletteEntries {
  readonly pages: readonly PalettePage[];
  readonly actions: readonly PaletteAction[];
  /** Closes the palette, and then acts. */
  readonly onChoose: (act: () => void) => void;
  readonly onGo: (href: string) => void;
}
