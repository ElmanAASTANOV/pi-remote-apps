//! A connection with a visitor, plain or encrypted. It hangs up on those who stop taking what they asked for.

use crate::world::Seat;
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll, ready};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::{Instant, Sleep, sleep};
use tokio_rustls::server::TlsStream;

const PATIENCE: Duration = Duration::from_secs(60);

pub enum Line {
    Plain(TcpStream),
    Secure(Box<TlsStream<TcpStream>>),
}

pub struct Stream {
    line: Line,
    /// Runs while the visitor takes nothing.
    stuck: Option<Pin<Box<Sleep>>>,
    _seat: Seat,
}

impl Stream {
    pub fn new(line: Line, seat: Seat) -> Self {
        Stream { line, stuck: None, _seat: seat }
    }

    fn watched<T>(&mut self, cx: &mut Context<'_>, result: Poll<io::Result<T>>) -> Poll<io::Result<T>> {
        if result.is_ready() {
            self.stuck = None;
            return result;
        }
        let wait = self.stuck.get_or_insert_with(|| Box::pin(sleep(PATIENCE)));
        if wait.deadline() > Instant::now() {
            ready!(wait.as_mut().poll(cx));
        }
        Poll::Ready(Err(io::ErrorKind::TimedOut.into()))
    }
}

/// Runs the same call on whichever kind of line it is.
macro_rules! on {
    ($me:expr, $line:ident => $call:expr) => {
        match &mut $me.line {
            Line::Plain(l) => { let $line = Pin::new(l); $call }
            Line::Secure(l) => { let $line = Pin::new(&mut **l); $call }
        }
    };
}

impl AsyncRead for Stream {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<io::Result<()>> {
        on!(self, l => l.poll_read(cx, buf))
    }
}

impl AsyncWrite for Stream {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut Context<'_>, buf: &[u8]) -> Poll<io::Result<usize>> {
        let done = on!(self, l => l.poll_write(cx, buf));
        self.watched(cx, done)
    }
    fn poll_write_vectored(mut self: Pin<&mut Self>, cx: &mut Context<'_>, bufs: &[io::IoSlice<'_>]) -> Poll<io::Result<usize>> {
        let done = on!(self, l => l.poll_write_vectored(cx, bufs));
        self.watched(cx, done)
    }
    fn is_write_vectored(&self) -> bool {
        true
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let done = on!(self, l => l.poll_flush(cx));
        self.watched(cx, done)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let done = on!(self, l => l.poll_shutdown(cx));
        self.watched(cx, done)
    }
}
