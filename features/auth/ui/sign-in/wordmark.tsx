import { Logo } from "@/components/devboard/logo";

/** The logo at the top of the pages without the app shell. */
export function Wordmark() {
  return (
    <div className="w-full max-w-120">
      {/* The drawing has some clear space on its left, so its rows line up with the text below. */}
      <Logo variant="horizontal" className="-ms-1" />
    </div>
  );
}
