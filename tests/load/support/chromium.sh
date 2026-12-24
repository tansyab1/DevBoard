#!/bin/sh
# The Chromium of the pinned Playwright, for Lighthouse. Otherwise it takes whatever Chrome this machine has.
exec "$(node --input-type=module --eval '
  import { chromium } from "@playwright/test";
  process.stdout.write(chromium.executablePath());
')" "$@"
