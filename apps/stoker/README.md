# Stoker

A small program that keeps your own apps running on a Raspberry Pi. It starts them with the Pi, starts them again when they fail, keeps their logs, and stops one that uses too much memory. [Pi Remote](https://github.com/ElmanAASTANOV/pi-remote) shows and changes all of it under Services.

**What runs on the Pi:** one program, all the time, started by systemd. It needs a 64-bit processor from Intel or AMD, or one of ARM.

- **Program:** `/usr/local/bin/stoker`, for all other services through `stoker call`, `stoker list`, `stoker watch` and `stoker logs`
- **Services:** one file for each in `/etc/stoker/services`
- **Their folders:** `/var/lib/stoker/apps`

**What it can't do:** run programs in containers, or limit how much of the processor one may take.

How to write a file for a service by hand: see "Service Manager and Stoker" in the [README of Pi Remote](https://github.com/ElmanAASTANOV/pi-remote#service-manager-and-stoker).

## Build and test

| Command | |
|---|---|
| `scripts/build-pi stoker` | Finished programs for each processor, in `apps/stoker/pi/dist` |
| `scripts/test-pi stoker` | All tests with the finished program, in a container. Needs Docker |
