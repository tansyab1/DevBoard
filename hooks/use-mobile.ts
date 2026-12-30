import { useCallback, useSyncExternalStore } from "react";

/** `breakpoint.md` and `breakpoint.lg` of design/tokens.json. The test compares them. */
const MD = 768;
const LG = 1024;

const useMediaQuery = (query: string) =>
  useSyncExternalStore(
    useCallback(
      (onChange: () => void) => {
        const list = window.matchMedia(query);
        list.addEventListener("change", onChange);
        return () => list.removeEventListener("change", onChange);
      },
      [query],
    ),
    () => window.matchMedia(query).matches,
    // The server does not know the width. CSS must make the first render right at every width.
    () => false,
  );

/** Below 768 px: `BottomTabBar` and no sidebar. False on the server and while hydrating. */
export const useIsMobile = () => useMediaQuery(`(width < ${MD}px)`);

/** 768 to 1023 px: the sidebar is always a rail. False on the server and while hydrating. */
export const useIsRailWidth = () => useMediaQuery(`(width >= ${MD}px) and (width < ${LG}px)`);
