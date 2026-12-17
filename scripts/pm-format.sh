#!/bin/sh
# Usage: pm-format.sh <pm-dir>
# Checks the .pm/ format version (the integer in <pm-dir>/format) against the
# highest this plugin understands, KNOWN below (hooks/pm.ts's FORMAT_VERSION
# says the same; tests check they agree). Prints the format, or `none` when
# the file is missing (a .pm/ from before format versions: format 1).
# Exit 0: this plugin can write it. Exit 1: unreadable (not an integer).
# Exit 6: newer than this plugin knows: refuse to write ("update the pm plugin").
set -eu

KNOWN=1

if [ $# -ne 1 ]; then
    echo "usage: pm-format.sh <pm-dir>" >&2
    exit 1
fi
f=$1/format

if [ ! -f "$f" ]; then
    echo none
    exit 0
fi
v=$(tr -d ' \t\r\n' < "$f")
case $v in
    '' | *[!0-9]*) echo "$f doesn't hold a format number: '$v'" >&2; exit 1 ;;
esac
echo "$v"
if [ "$v" -gt "$KNOWN" ]; then
    echo "this .pm/ uses format $v, newer than this pm plugin knows ($KNOWN): update the pm plugin, then rerun" >&2
    exit 6
fi
