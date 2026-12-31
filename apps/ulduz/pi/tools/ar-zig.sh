#!/bin/sh
command -v zig >/dev/null && exec zig ar "$@"
exec python3 -m ziglang ar "$@"
