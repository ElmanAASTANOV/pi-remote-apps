#!/bin/sh
# The C compiler for each processor: zig turns SQLite and WebP into code for them. It only compiles, and Rust links.
case "$TARGET" in # cargo sets it
  arm-*) on=arm-linux-musleabihf cpu=arm1176jzf_s ;;
  aarch64-*) on=aarch64-linux-musl cpu=baseline ;;
  x86_64-*) on=x86_64-linux-musl cpu=baseline ;;
  *) echo "cc-zig.sh doesn't know the target '$TARGET'" >&2; exit 1 ;;
esac
n=$#
while [ "$n" -gt 0 ]; do
  a=$1; shift; n=$((n - 1))
  # zig has other names for these
  case "$a" in --target=* | -march=* | -mcpu=* | -mfpu=* | -mfloat-abi=*) ;; *) set -- "$@" "$a" ;; esac
done
set -- cc -target "$on" -mcpu="$cpu" -fno-sanitize=all "$@"
command -v zig >/dev/null && exec zig "$@"
exec python3 -m ziglang "$@" # the one from pip has no command
