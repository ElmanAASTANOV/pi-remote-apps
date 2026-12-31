//! The line to one browser: WebSocket frames, read by the thread of the visitor and written by whoever has news. Writing never
//! waits. What a slow browser has not taken yet stays here, and one that falls too far behind has to come again.
use std::{io::{self, Read}, net::{Shutdown, TcpStream}, os::fd::AsRawFd, sync::{Mutex, MutexGuard}};

const MOST_WAITING: usize = 1 << 20;
/// Nothing a browser says is longer.
const LONGEST: usize = 8 << 10;

pub struct Line { stream: TcpStream, waiting: Mutex<Vec<u8>> }
pub enum Said { Text(String), Bytes(Vec<u8>), Nothing, Bye }

impl Line {
    pub fn new(stream: TcpStream) -> Line { Line { stream, waiting: Mutex::default() } }
    fn waiting(&self) -> MutexGuard<'_, Vec<u8>> { self.waiting.lock().unwrap_or_else(|e| e.into_inner()) }
    pub fn text(&self, text: &str) { self.frame(1, text.as_bytes()) }
    pub fn bytes(&self, bytes: &[u8]) { self.frame(2, bytes) }
    pub fn close(&self) { let _ = self.stream.shutdown(Shutdown::Both); }

    fn frame(&self, kind: u8, body: &[u8]) {
        let mut w = self.waiting();
        if w.len() + body.len() > MOST_WAITING { return self.close() }
        w.push(0x80 | kind);
        match body.len() {
            n @ 0..126 => w.push(n as u8),
            n @ 126..65_536 => { w.push(126); w.extend((n as u16).to_be_bytes()) }
            n => { w.push(127); w.extend((n as u64).to_be_bytes()) }
        }
        w.extend(body);
        self.push(&mut w);
    }
    /// Sends what still waits.
    pub fn flush(&self) { let mut w = self.waiting(); if !w.is_empty() { self.push(&mut w) } }
    fn push(&self, w: &mut Vec<u8>) {
        let mut sent = 0;
        while sent < w.len() {
            #[cfg(target_os = "linux")] let how = libc::MSG_DONTWAIT | libc::MSG_NOSIGNAL;
            #[cfg(not(target_os = "linux"))] let how = libc::MSG_DONTWAIT;
            // SAFETY: the pointer and the length are those of what is left in `w`.
            let n = unsafe { libc::send(self.stream.as_raw_fd(), w[sent..].as_ptr().cast(), w.len() - sent, how) };
            if n > 0 { sent += n as usize; continue }
            match io::Error::last_os_error().kind() { io::ErrorKind::Interrupted => continue, io::ErrorKind::WouldBlock => break, _ => { self.close(); sent = w.len() } }
        }
        w.drain(..sent);
        if w.is_empty() && w.capacity() > 16 << 10 { *w = Vec::new() }
    }

    pub fn hear(&self) -> io::Result<Said> {
        let mut s = &self.stream;
        let mut head = [0; 2];
        s.read_exact(&mut head)?;
        let (kind, masked) = (head[0] & 15, head[1] & 128 != 0);
        let len = match head[1] & 127 { 126 => { let mut b = [0; 2]; s.read_exact(&mut b)?; u16::from_be_bytes(b) as usize } 127 => return Err(io::ErrorKind::InvalidData.into()), n => n as usize };
        // all a browser sends is masked and, being short, in one piece
        if !masked || head[0] & 0x80 == 0 || len > LONGEST { return Err(io::ErrorKind::InvalidData.into()) }
        let mut mask = [0; 4];
        s.read_exact(&mut mask)?;
        let mut body = vec![0; len];
        s.read_exact(&mut body)?;
        for (i, b) in body.iter_mut().enumerate() { *b ^= mask[i & 3] }
        Ok(match kind {
            1 => Said::Text(String::from_utf8(body).map_err(|_| io::ErrorKind::InvalidData)?),
            2 => Said::Bytes(body),
            8 => Said::Bye,
            9 => { self.frame(10, &body); Said::Nothing }
            _ => Said::Nothing,
        })
    }
}
