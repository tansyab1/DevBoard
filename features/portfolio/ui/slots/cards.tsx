import type { ListFacts, OverviewView } from "../overview-table/view";

export interface CardsProps {
  /** Nothing while the apps load. */
  view?: OverviewView;
  facts?: ListFacts;
}

/**
 * The apps as cards. `useRowWindow()` keeps a long list short. The style sheet decides whether they show.
 * @stub T-075
 */
export const Cards: (props: CardsProps) => React.ReactNode = () => null;
