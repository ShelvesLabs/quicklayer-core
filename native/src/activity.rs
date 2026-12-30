//! Whether the player is touching the controls, from how long ago the last input came. Only that
//! instant is read: never which control, key or position.

use serde_json::{Value, json};

/// How long after the last input the player counts as idle, in ms.
pub const IDLE_AFTER_MS: u64 = 30_000;

/// The player's activity at an instant.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Activity {
    /// Input came within the last [`IDLE_AFTER_MS`]; `since` is the last input.
    Active { since: u64 },
    /// No input for [`IDLE_AFTER_MS`] or more; `since` is when that time was up.
    Idle { since: u64 },
    /// The system gives no time of the last input here.
    Unavailable,
}

/// The activity at `now`, both in ms since the epoch, from the time since the last input.
pub fn at(now: u64, idle_for: Option<u64>) -> Activity {
    let Some(idle_for) = idle_for else {
        return Activity::Unavailable;
    };
    let last = now.saturating_sub(idle_for);
    if idle_for < IDLE_AFTER_MS {
        Activity::Active { since: last }
    } else {
        Activity::Idle {
            since: last + IDLE_AFTER_MS,
        }
    }
}

impl Activity {
    /// The reply's result: the state and when it set in, `since` null when unavailable.
    pub fn to_json(self) -> Value {
        match self {
            Activity::Active { since } => json!({"state": "active", "since": since}),
            Activity::Idle { since } => json!({"state": "idle", "since": since}),
            Activity::Unavailable => json!({"state": "unavailable", "since": null}),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_within_the_idle_time_dated_by_the_last_input() {
        assert_eq!(at(100_000, Some(5_000)), Activity::Active { since: 95_000 });
    }

    #[test]
    fn idle_from_when_the_idle_time_is_up() {
        assert_eq!(at(100_000, Some(40_000)), Activity::Idle { since: 90_000 });
        assert_eq!(
            at(100_000, Some(IDLE_AFTER_MS)),
            Activity::Idle { since: 100_000 }
        );
    }

    #[test]
    fn unavailable_without_a_time() {
        assert_eq!(at(100_000, None), Activity::Unavailable);
        assert_eq!(at(1, None).to_json()["since"], Value::Null);
    }
}
