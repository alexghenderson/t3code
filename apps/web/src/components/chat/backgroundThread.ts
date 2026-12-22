import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext } from "react";

/**
 * True for a thread kept mounted under Settings or Usage, or shown as a side chat in its
 * parent's panel; its global shortcuts and listeners stand down. A thread pop-out is in the
 * front of its own window, so it is not one: its listeners go on that window.
 */
export const BackgroundThreadContext = createContext(false);

/** True only for a thread kept mounted out of sight under Settings or Usage. */
export const HiddenThreadContext = createContext(false);

/** Where a thread's links open when its right panel is not on screen. */
export interface OffscreenThreadPanel {
  /** Shows the thread's own page once another item has opened in its panel, out of sight otherwise. */
  readonly showThreadPage: (threadRef: ScopedThreadRef) => void;
  /** Shows the thread's integrated browser beside the host once a link has opened in it. */
  readonly showBrowser: (threadRef: ScopedThreadRef) => void;
  /** Takes a plain click on an item the host shows itself, such as a pull request; true when taken. */
  readonly openInPlace: (href: string, opener: HTMLElement | null) => boolean;
}

/** Set where no thread's right panel is on screen, as beside a workflow run. */
export const OffscreenThreadPanelContext = createContext<OffscreenThreadPanel | null>(null);
