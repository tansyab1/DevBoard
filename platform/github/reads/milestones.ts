import { z } from "zod";
import type { GithubGateway, Repository } from "../gateway";
import { count, id, itemNumber, pageOf, time, title } from "./fields";
import {
  NO_VALIDATOR,
  PAGE_SIZE,
  readFollowing,
  readProbe,
  requestOptions,
  type Probed,
  type ProbeOptions,
} from "./pages";

const milestoneSchema = (repository: Repository) =>
  z
    .looseObject({
      id,
      number: itemNumber,
      title,
      due_on: time.nullable(),
      open_issues: count,
      closed_issues: count,
      html_url: z.string(),
    })
    .transform((body) => ({
      id: body.id,
      number: body.number,
      title: body.title,
      dueOn: body.due_on,
      openIssues: body.open_issues,
      closedIssues: body.closed_issues,
      url: pageOf(body.html_url, repository, "milestone", body.number),
    }));
export type Milestone = Readonly<z.infer<ReturnType<typeof milestoneSchema>>>;

/**
 * All open milestones, by their due date.
 *
 * The validator of an answer is that of its first page. A change behind a page that is full, or that has a
 * next one, could stay unseen. So such a list has no validator and is read again each time.
 */
export async function readMilestones(
  gateway: GithubGateway,
  options: ProbeOptions,
): Promise<Probed<readonly Milestone[]>> {
  const request = {
    ...requestOptions(options),
    route: "GET /repos/{owner}/{repo}/milestones",
    parameters: { state: "open", per_page: PAGE_SIZE },
    schema: z.array(milestoneSchema(options.repository)).transform((items) => ({ items })),
  } as const;
  const first = await readProbe(gateway, request, PAGE_SIZE, options.validator);
  if (!first.isChanged) return first;
  const { items, nextPage } = first.data;
  const isWhole = nextPage === null && items.length < PAGE_SIZE;
  const { items: all } = await readFollowing(gateway, request, first.data);
  return { isChanged: true, data: all, validator: isWhole ? first.validator : NO_VALIDATOR };
}
