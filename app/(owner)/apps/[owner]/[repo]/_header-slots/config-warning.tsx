import { readConfigWarning } from "@/features/repo-content/application";
import { ConfigWarningAlert } from "@/features/repo-content/ui/config-warning";
import { logger } from "@/platform/logging";

/** What is wrong in the `.devboard.yml` of the app, under its header. */
export async function ConfigWarning({ appId }: { appId: string }) {
  const warning = await read(appId);
  return warning && <ConfigWarningAlert warning={warning} />;
}

/** The header is of more use than its warning, so it stays without it. */
async function read(appId: string) {
  try {
    return await readConfigWarning(appId);
  } catch (error) {
    logger.error("the warning about .devboard.yml could not be read", { appId }, error);
    return null;
  }
}
