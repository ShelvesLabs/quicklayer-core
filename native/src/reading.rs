//! One reading of play history: why it is refused, when it ends, and the turn it takes.

use std::io::{self, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

/// Inside the 30 seconds the panel waits for an answer.
pub const READ_TIME: Duration = Duration::from_secs(25);
const CHUNK: usize = 1024 * 1024;

/// Why a reading gives nothing: a fixed code, never a name, a path or a text of the file.
#[derive(Debug)]
pub enum Fail {
    Refused(&'static str),
    Io(io::Error),
    /// A request that is not one of the frontend's: a part missing, or of another kind.
    Malformed,
}

impl From<io::Error> for Fail {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<crate::values::Refusal> for Fail {
    fn from(refusal: crate::values::Refusal) -> Self {
        match refusal {
            crate::values::Refusal::Bad(_) => Self::Malformed,
            crate::values::Refusal::Outside(_) => Self::Refused("unreadable"),
            crate::values::Refusal::Io(error) => Self::Io(error),
        }
    }
}

pub type Outcome<T> = Result<T, Fail>;

/// The end of one reading: when it is stopped, or when its time is up.
#[derive(Debug, Clone)]
pub struct Reading {
    stopped: Arc<AtomicBool>,
    ends: Instant,
}

impl Reading {
    pub fn new(time: Duration) -> Self {
        Self {
            stopped: Arc::new(AtomicBool::new(false)),
            ends: Instant::now() + time,
        }
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }

    fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    pub fn over(&self) -> bool {
        self.is_stopped() || Instant::now() > self.ends
    }

    pub fn check(&self) -> Outcome<()> {
        match (self.over(), self.is_stopped()) {
            (false, _) => Ok(()),
            (true, true) => Err(Fail::Refused("stopped")),
            (true, false) => Err(Fail::Refused("timed-out")),
        }
    }

    /// Copies a source of up to `limit` bytes, however many it says it holds.
    pub fn pour(&self, mut source: impl Read, mut target: impl Write, limit: usize) -> Outcome<()> {
        let mut chunk = vec![0u8; CHUNK];
        let mut left = limit;
        loop {
            let read = source.read(&mut chunk)?;
            if read == 0 {
                return Ok(());
            }
            self.check()?;
            left = left.checked_sub(read).ok_or(Fail::Refused("too-large"))?;
            target.write_all(&chunk[..read])?;
        }
    }
}

fn reason_of(error: &io::Error) -> &'static str {
    const ENOSPC: i32 = nix::errno::Errno::ENOSPC as i32;
    const EDQUOT: i32 = nix::errno::Errno::EDQUOT as i32;
    match (error.kind(), error.raw_os_error()) {
        (io::ErrorKind::NotFound, _) => "missing",
        (_, Some(ENOSPC | EDQUOT)) => "no-room",
        _ => "unreadable",
    }
}

pub fn refusal(reason: &str) -> Value {
    json!({"ok": false, "reason": reason})
}

/// The text read, or why there is none.
pub fn answer(read: Outcome<String>) -> Value {
    match read {
        Ok(text) => json!({"ok": true, "text": text}),
        Err(Fail::Refused(reason)) => refusal(reason),
        Err(Fail::Io(error)) => refusal(reason_of(&error)),
        Err(Fail::Malformed) => refusal("bad-request"),
    }
}

/// Readings one at a time.
#[derive(Default)]
pub struct Turn {
    reading: Mutex<Option<Reading>>,
}

impl Turn {
    pub fn take(&self, read: impl FnOnce(&Reading) -> Outcome<String>) -> Value {
        let Some(reading) = self.claim() else {
            return refusal("busy");
        };
        let answered = answer(read(&reading));
        reading.stop();
        *self.slot() = None;
        answered
    }

    fn slot(&self) -> std::sync::MutexGuard<'_, Option<Reading>> {
        self.reading.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn claim(&self) -> Option<Reading> {
        let mut slot = self.slot();
        if slot.is_some() {
            return None;
        }
        let reading = Reading::new(READ_TIME);
        *slot = Some(reading.clone());
        Some(reading)
    }

    pub fn stop(&self) {
        if let Some(reading) = self.slot().as_ref() {
            reading.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pours_up_to_the_limit_and_no_further() {
        let reading = Reading::new(READ_TIME);
        let mut out = Vec::new();
        assert!(reading.pour(&b"abcd"[..], &mut out, 4).is_ok());
        assert!(matches!(
            reading.pour(&b"abcde"[..], &mut Vec::new(), 4),
            Err(Fail::Refused("too-large"))
        ));
    }

    #[test]
    fn tells_stopped_from_timed_out() {
        let late = Reading::new(Duration::ZERO);
        std::thread::sleep(Duration::from_millis(2));
        assert!(matches!(late.check(), Err(Fail::Refused("timed-out"))));
        let stopped = Reading::new(READ_TIME);
        stopped.stop();
        assert!(matches!(stopped.check(), Err(Fail::Refused("stopped"))));
    }

    #[test]
    fn answers_a_system_reason_or_unreadable() {
        let missing = io::Error::from(io::ErrorKind::NotFound);
        assert_eq!(answer(Err(missing.into()))["reason"], "missing");
        let full = io::Error::from_raw_os_error(nix::errno::Errno::ENOSPC as i32);
        assert_eq!(answer(Err(full.into()))["reason"], "no-room");
        let other = io::Error::from(io::ErrorKind::PermissionDenied);
        assert_eq!(answer(Err(other.into()))["reason"], "unreadable");
    }

    #[test]
    fn takes_one_reading_at_a_time() {
        let turn = Turn::default();
        let inner = turn.take(|_| Ok(turn.take(|_| Ok(String::new()))["reason"].to_string()));
        assert_eq!(inner["text"], "\"busy\"");
        assert_eq!(turn.take(|_| Ok("x".into()))["text"], "x");
    }

    #[test]
    fn stops_the_reading_under_way() {
        let turn = Turn::default();
        let answered = turn.take(|reading| {
            turn.stop();
            reading.check().map(|()| String::new())
        });
        assert_eq!(answered["reason"], "stopped");
    }
}
