#!/bin/sh
# Started by `pnpm test:lighthouse` (lighthouserc.json). Lighthouse CI kills this script and all its children
# when it has finished, which would also kill the clean-up of the stack. So the server is no child of it: the
# inner shell ends at once. The server ends when its input closes, which happens when Lighthouse CI ends.
# If the server ends first, `cat` ends too, and Lighthouse CI hears that it failed.
exec 3<&0
(node --import tsx tests/load/support/lighthouse.ts <&3 3<&- &) | cat
exit 1
