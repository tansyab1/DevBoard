interface Place {
  readonly owner: string;
  readonly name: string;
}

/** Whether the repository was renamed or transferred. The links in all stored HTML lead to the old place then. */
export const hasMoved = (before: Place, after: Place): boolean =>
  before.owner !== after.owner || before.name !== after.name;
