import type { ScopedThreadRef } from "@t3tools/contracts";
import { createContext } from "react";

/**
 * True for a thread kept mounted under Settings or Usage, or shown as a side chat in its
 * parent's panel; its global shortcuts and listeners stand down.
 */
export const BackgroundThreadContext = createContext(false);

/** True only for a thread kept mounted out of sight under Settings or Usage. */
export const HiddenThreadContext = createContext(false);

/**
 * Set where no thread's right panel is on screen, as beside a workflow run: shows the thread's own
 * page once a link has opened in its integrated browser, which would otherwise open out of sight.
 */
export const OffscreenThreadPanelContext = createContext<
  ((threadRef: ScopedThreadRef) => void) | null
>(null);
