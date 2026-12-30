//! What goes back to the visitor, piece by piece. Nothing here ever holds a whole answer, only the cache does.

use crate::balance::Active;
use crate::cache::Taking;
use crate::proxy::{Pool, Sender};
use crate::world::Count;
use bytes::Bytes;
use flate2::{Compress, Compression, FlushCompress, Status};
use hyper::body::{Body, Frame, Incoming, SizeHint};
use std::cell::Cell;
use std::fs::File;
use std::io;
use std::os::unix::fs::FileExt;
use std::pin::Pin;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::Ordering::Relaxed;
use std::task::{Context, Poll, ready};
use std::time::Duration;
use tokio::sync::OwnedSemaphorePermit;
use tokio::task::JoinHandle;
use tokio::time::{Instant, Sleep, sleep_until};

pub type Error = Box<dyn std::error::Error + Send + Sync>;
pub type Out = Pin<Box<dyn Body<Data = Bytes, Error = Error>>>;
type Next = Poll<Option<Result<Frame<Bytes>, Error>>>;

/// Something that is there already, or nothing.
pub struct Whole(pub Option<Bytes>);

impl Body for Whole {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Next {
        Poll::Ready(self.0.take().filter(|b| !b.is_empty()).map(|b| Ok(Frame::data(b))))
    }
    fn is_end_stream(&self) -> bool {
        self.0.as_ref().is_none_or(Bytes::is_empty)
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.0.as_ref().map_or(0, Bytes::len) as u64)
    }
}

pub fn whole(bytes: impl Into<Bytes>) -> Out {
    Box::pin(Whole(Some(bytes.into())))
}

/// The answer of an app. When it is through, the connection to the app is free for the next request.
pub struct Passing {
    pub from: Incoming,
    pub sender: Option<Sender>,
    pub pool: Pool,
    pub active: Active,
}

impl Passing {
    fn end(&mut self) {
        if let Some(sender) = self.sender.take() {
            self.pool.keep(&self.active.0.address, sender);
        }
    }
}

impl Body for Passing {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Next {
        let next = ready!(Pin::new(&mut self.from).poll_frame(cx));
        match &next {
            Some(Err(_)) => self.sender = None,
            Some(Ok(_)) if !self.from.is_end_stream() => {}
            _ => self.end(),
        }
        Poll::Ready(next.map(|r| r.map_err(Into::into)))
    }
    fn is_end_stream(&self) -> bool {
        self.from.is_end_stream()
    }
    fn size_hint(&self) -> SizeHint {
        self.from.size_hint()
    }
}

/// What a visitor sends to an app. Knows when the last piece came, and stops at the size the settings allow.
pub struct Upload {
    pub from: Option<Incoming>,
    pub left: u64,
    pub moved: Rc<Cell<Instant>>,
    pub too_large: Rc<Cell<bool>>,
    pub wait: Option<Pin<Box<Sleep>>>,
}

/// A visitor who sends nothing for this long has gone.
const SILENCE: Duration = Duration::from_secs(60);

impl Body for Upload {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Next {
        let Some(from) = &mut self.from else { return Poll::Ready(None) };
        let Poll::Ready(next) = Pin::new(from).poll_frame(cx) else {
            let until = self.moved.get() + SILENCE;
            let wait = self.wait.get_or_insert_with(|| Box::pin(sleep_until(until)));
            if wait.deadline() != until {
                wait.as_mut().reset(until);
            }
            ready!(wait.as_mut().poll(cx));
            return Poll::Ready(Some(Err("the visitor stopped sending".into())));
        };
        self.moved.set(Instant::now());
        if let Some(data) = next.as_ref().and_then(|n| n.as_ref().ok()?.data_ref()) {
            match self.left.checked_sub(data.len() as u64) {
                Some(left) => self.left = left,
                None => {
                    self.too_large.set(true);
                    return Poll::Ready(Some(Err("too large".into())));
                }
            }
        }
        Poll::Ready(next.map(|r| r.map_err(Into::into)))
    }
    fn is_end_stream(&self) -> bool {
        self.from.as_ref().is_none_or(Body::is_end_stream)
    }
    fn size_hint(&self) -> SizeHint {
        self.from.as_ref().map_or(SizeHint::with_exact(0), Body::size_hint)
    }
}

/// A file or a part of it. The helper thread reads it, as a slow memory card would hold up everybody else.
pub struct FilePart {
    file: Arc<File>,
    at: u64,
    left: u64,
    reading: Option<JoinHandle<io::Result<Bytes>>>,
}

const PIECE: u64 = 32 * 1024;

impl FilePart {
    pub fn new(file: File, at: u64, left: u64) -> Self {
        FilePart { file: Arc::new(file), at, left, reading: None }
    }
}

impl Body for FilePart {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Next {
        if self.left == 0 {
            return Poll::Ready(None);
        }
        let (file, at, size) = (self.file.clone(), self.at, self.left.min(PIECE) as usize);
        let reading = self.reading.get_or_insert_with(|| tokio::task::spawn_blocking(move || {
            let mut piece = vec![0; size];
            let n = file.read_at(&mut piece, at)?;
            piece.truncate(n);
            Ok(piece.into())
        }));
        let piece = ready!(Pin::new(reading).poll(cx))??;
        self.reading = None;
        if piece.is_empty() {
            return Poll::Ready(Some(Err("the file got shorter meanwhile".into())));
        }
        self.at += piece.len() as u64;
        self.left -= piece.len() as u64;
        Poll::Ready(Some(Ok(Frame::data(piece))))
    }
    fn is_end_stream(&self) -> bool {
        self.left == 0
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.left)
    }
}

/// Makes text smaller with gzip.
pub struct Squeezed {
    from: Out,
    gzip: Compress,
    /// There is text inside that has not come out yet.
    holds: bool,
    ended: bool,
    _turn: OwnedSemaphorePermit,
}

impl Squeezed {
    pub fn new(from: Out, turn: OwnedSemaphorePermit) -> Self {
        // The fastest kind, as this chip is slow. It still makes pages three to four times smaller.
        Squeezed { from, gzip: Compress::new_gzip(Compression::new(1), 15), holds: false, ended: false, _turn: turn }
    }

    fn push(&mut self, mut text: &[u8], how: FlushCompress) -> Result<Vec<u8>, Error> {
        let mut out = Vec::with_capacity(text.len() / 3 + 256);
        loop {
            let before = self.gzip.total_in();
            let status = self.gzip.compress_vec(text, &mut out, how)?;
            text = &text[(self.gzip.total_in() - before) as usize..];
            // Room left over means that all of it came out.
            let done = match how {
                FlushCompress::Finish => status == Status::StreamEnd,
                _ => text.is_empty() && out.len() < out.capacity(),
            };
            if done {
                return Ok(out);
            }
            out.reserve(1024);
        }
    }
}

impl Body for Squeezed {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Next {
        while !self.ended {
            let out = match self.from.as_mut().poll_frame(cx) {
                Poll::Ready(Some(Ok(frame))) => {
                    let Ok(data) = frame.into_data() else { continue };
                    self.holds = true;
                    self.push(&data, FlushCompress::None)?
                }
                Poll::Ready(Some(Err(e))) => return Poll::Ready(Some(Err(e))),
                Poll::Ready(None) => {
                    self.ended = true;
                    self.push(&[], FlushCompress::Finish)?
                }
                // The app takes its time, so the visitor gets what there is so far.
                Poll::Pending if self.holds => {
                    self.holds = false;
                    self.push(&[], FlushCompress::Sync)?
                }
                Poll::Pending => return Poll::Pending,
            };
            if !out.is_empty() {
                return Poll::Ready(Some(Ok(Frame::data(out.into()))));
            }
        }
        Poll::Ready(None)
    }
    fn is_end_stream(&self) -> bool {
        self.ended
    }
}

/// Counts what goes out, and hands a copy to the cache.
pub struct Counted {
    pub from: Out,
    pub count: Arc<Count>,
    pub taking: Option<Taking>,
}

impl Body for Counted {
    type Data = Bytes;
    type Error = Error;
    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Next {
        let next = ready!(self.from.as_mut().poll_frame(cx));
        match &next {
            Some(Ok(frame)) => {
                if let Some(data) = frame.data_ref() {
                    self.count.bytes.fetch_add(data.len() as u64, Relaxed);
                    if let Some(t) = &mut self.taking {
                        t.add(data);
                    }
                }
                // Nobody may ask again after the last piece, so this may be the end.
                if self.from.is_end_stream()
                    && let Some(taking) = self.taking.take()
                {
                    taking.finish();
                }
            }
            Some(Err(_)) => self.taking = None,
            None => drop(self.taking.take().map(Taking::finish)),
        }
        Poll::Ready(next)
    }
    fn is_end_stream(&self) -> bool {
        self.from.is_end_stream()
    }
    fn size_hint(&self) -> SizeHint {
        self.from.size_hint()
    }
}
