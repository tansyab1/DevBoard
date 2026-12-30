import { matchScore } from "@/components/ui/command";

/** So that an app with exactly this name stands before one that only has it as a topic. */
const TOPIC_WEIGHT = 0.9;

export interface Findable {
  readonly names: readonly string[];
  readonly topics?: readonly string[];
}

export interface Section<Option extends Findable> {
  readonly heading: string;
  readonly options: readonly Option[];
}

/** The best match among the texts. Each counts alone, or the letters of two topics would match together. */
const scoreOf = ({ names, topics = [] }: Findable, query: string): number =>
  Math.max(
    ...names.map((name) => matchScore(name, query)),
    ...topics.map((topic) => matchScore(topic, query) * TOPIC_WEIGHT),
  );

/**
 * The options that match, best first, in the sections that have any, the one with the best option first
 * (S7). Without a query everything stays in its order.
 *
 * cmdk could do this, but it moves the elements on its own, and leaves those in their old order that come
 * into a list that is searched already: with the first letter, or when the apps arrive late.
 */
export function rank<Option extends Findable>(
  sections: readonly Section<Option>[],
  query: string,
): readonly Section<Option>[] {
  const text = query.trim();
  if (text === "") return sections.filter(({ options }) => options.length > 0);
  return sections
    .map(({ heading, options }) => {
      const scored = options.map((option) => ({ option, score: scoreOf(option, text) }));
      return {
        heading,
        best: Math.max(0, ...scored.map(({ score }) => score)),
        options: scored
          .filter(({ score }) => score > 0)
          .toSorted((one, other) => other.score - one.score)
          .map(({ option }) => option),
      };
    })
    .filter(({ best }) => best > 0)
    .toSorted((one, other) => other.best - one.best)
    .map(({ heading, options }) => ({ heading, options }));
}
