import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/app/fonts.css";
import "@/app/globals.css";
import { InboxItem } from "@/components/devboard/inbox-item";
import { InboxItemSkeleton } from "@/components/devboard/inbox-item-skeleton";
import { IntlProvider } from "@/i18n/intl-provider";
import { ServerClockProvider } from "@/lib/datetime/server-clock-provider";
import messages from "@/messages/en.json";
import { INBOX_STATES, INBOX_TIME, STANDARD_INBOX } from "@/tests/fixtures/inbox-items";

/** design: "8 `InboxItem` skeletons". */
const SKELETONS = 8;
const LISTS = { standard: STANDARD_INBOX, states: Object.values(INBOX_STATES) } as const;

const ignore = () => undefined;

function Page() {
  const name = location.hash.slice(1);
  const { common, contributor, inbox, time } = messages;

  return (
    <IntlProvider messages={{ common, contributor, inbox, time }}>
      <ServerClockProvider serverTime={INBOX_TIME}>
        <main aria-busy={name === "loading"}>
          <h1>{inbox.heading}</h1>
          {name === "loading" ? (
            <ul>
              {Array.from({ length: SKELETONS }, (_, index) => (
                <InboxItemSkeleton key={index} />
              ))}
            </ul>
          ) : (
            <ul>
              {LISTS[name as keyof typeof LISTS].map((item) => (
                <InboxItem
                  key={item.id}
                  item={item}
                  onOpen={ignore}
                  onDismiss={ignore}
                  onRestore={ignore}
                />
              ))}
            </ul>
          )}
        </main>
      </ServerClockProvider>
    </IntlProvider>
  );
}

const root = document.querySelector("#root");
if (!root) throw new Error("The page has no root");
createRoot(root).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
