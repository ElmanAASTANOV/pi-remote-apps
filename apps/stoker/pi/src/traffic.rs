//! Counts the bytes a service sends and receives. Linux keeps no such count, so a program of ten steps inside the
//! kernel adds up the packets of the service's control group. It costs next to nothing, and nothing at all when idle.

use std::fs::File;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::path::Path;

// From linux/bpf.h
const MAP_CREATE: libc::c_int = 0;
const MAP_LOOKUP: libc::c_int = 1;
const PROG_LOAD: libc::c_int = 5;
const PROG_ATTACH: libc::c_int = 8;
const ARRAY: u32 = 2;
const CGROUP_SKB: u32 = 8;
/// Leaves room for others, such as systemd's own counters.
const ALLOW_MULTI: u32 = 2;

/// Asks the kernel. `ask` has to have the layout the command wants.
fn bpf<T>(command: libc::c_int, ask: &T) -> io::Result<libc::c_long> {
    match unsafe { libc::syscall(libc::SYS_bpf, command, ask as *const T, size_of::<T>()) } {
        -1 => Err(io::Error::last_os_error()),
        answer => Ok(answer),
    }
}

fn file(fd: libc::c_long) -> OwnedFd {
    unsafe { OwnedFd::from_raw_fd(fd as i32) }
}

const fn op(code: u8, to: u8, from: u8, offset: i16, value: i32) -> u64 {
    // code: 8 bits, to: 4, from: 4, offset: 16, value: 32
    code as u64 | (to as u64) << 8 | (from as u64) << 12 | (offset as u16 as u64) << 16 | (value as u32 as u64) << 32
}

/// Adds the length of each packet to number `slot` of the map, and lets the packet through.
fn counter(map: i32, slot: i32) -> [u64; 11] {
    [
        op(0x61, 7, 1, 0, 0),    // r7 = packet length
        op(0x62, 10, 0, -4, slot), // on the stack: which number
        op(0xbf, 2, 10, 0, 0),   // r2 = where that is
        op(0x07, 2, 0, 0, -4),
        op(0x18, 1, 1, 0, map),  // r1 = the map, which takes two places
        0,
        op(0x85, 0, 0, 0, 1),    // r0 = where the number is
        op(0x15, 0, 0, 1, 0),    // skip the next one if there is none
        op(0xdb, 0, 7, 0, 0),    // add r7 to it, safe with several processors
        op(0xb7, 0, 0, 0, 1),    // 1 lets the packet through
        op(0x95, 0, 0, 0, 0),
    ]
}
pub struct Traffic {
    map: OwnedFd,
}

impl Traffic {
    /// Starts counting for a control group. The kernel drops the programs together with the group.
    pub fn count(group: &Path) -> io::Result<Traffic> {
        // Before 5.11, kernels took the memory for this from a small allowance, which services shall not inherit.
        let mut before = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
        let all = libc::rlimit { rlim_cur: libc::RLIM_INFINITY, rlim_max: libc::RLIM_INFINITY };
        let raised = unsafe { libc::getrlimit(libc::RLIMIT_MEMLOCK, &mut before) == 0 && libc::setrlimit(libc::RLIMIT_MEMLOCK, &all) == 0 };
        let result = Self::set_up(group);
        if raised {
            unsafe { libc::setrlimit(libc::RLIMIT_MEMLOCK, &before) };
        }
        result
    }

    fn set_up(group: &Path) -> io::Result<Traffic> {
        let group = File::open(group)?;
        // kind, size of a key, size of a value, how many, flags
        let map = file(bpf(MAP_CREATE, &[ARRAY, 4, 8, 2, 0])?);
        for way in [0u32, 1] {
            #[repr(C)]
            struct Load {
                kind: u32,
                count: u32,
                code: u64,
                license: u64,
                log: [u64; 2],
                rest: [u32; 2],
            }
            let code = counter(map.as_raw_fd(), way as i32);
            let license = c"MIT";
            let load = Load { kind: CGROUP_SKB, count: code.len() as u32, code: code.as_ptr() as usize as u64, license: license.as_ptr() as usize as u64, log: [0; 2], rest: [0; 2] };
            let program = file(bpf(PROG_LOAD, &load)?);
            bpf(PROG_ATTACH, &[group.as_raw_fd() as u32, program.as_raw_fd() as u32, way, ALLOW_MULTI])?;
        }
        Ok(Traffic { map })
    }

    /// Bytes in and out since the start.
    pub fn bytes(&self) -> Option<(u64, u64)> {
        let read = |slot: u32| {
            let mut value = 0u64;
            let ask = [self.map.as_raw_fd() as u64, &raw const slot as usize as u64, &raw mut value as usize as u64, 0];
            bpf(MAP_LOOKUP, &ask).ok().map(|_| value)
        };
        Some((read(0)?, read(1)?))
    }
}
