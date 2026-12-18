#!/bin/bash
# One backlog task, T-001. Without --yes the skill must ask before deleting:
# in a headless run that's a plain-text question ending the turn, so the
# task file is still there and nothing was committed.
. "$(dirname "$0")/../_scaffold/lib.sh"
make_project
setup_pm
open_release_next
add_task backlog T-001 fix-the-footer-typo title="Fix the footer typo"
pm_commit "Add T-001 Fix the footer typo"
