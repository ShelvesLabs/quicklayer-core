//! How long ago the session's last input came, as the system keeps it for itself: no permission is
//! asked and no input is read, only that duration.

#[cfg(target_os = "macos")]
use std::process::Command;

/// The time since the last input, in ms, or `None` where the system does not give it.
pub trait LastInput {
    fn idle_for(&self) -> Option<u64>;
}

/// The system's own count, per platform.
pub struct System;

impl LastInput for System {
    fn idle_for(&self) -> Option<u64> {
        system_idle_for()
    }
}

#[cfg(target_os = "macos")]
fn system_idle_for() -> Option<u64> {
    let out = Command::new("/usr/sbin/ioreg")
        .args(["-c", "IOHIDSystem", "-r", "-d", "1", "-k", "HIDIdleTime"])
        .output()
        .ok()?;
    hid_idle_ms(&String::from_utf8_lossy(&out.stdout))
}

#[cfg(not(target_os = "macos"))]
fn system_idle_for() -> Option<u64> {
    None
}

/// The `HIDIdleTime` of the HID system's registry entry, in nanoseconds there, in ms here.
pub fn hid_idle_ms(registry: &str) -> Option<u64> {
    let line = registry.lines().find(|l| l.contains("\"HIDIdleTime\""))?;
    let value = line.split('=').nth(1)?.trim();
    value.parse::<u64>().ok().map(|ns| ns / 1_000_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_idle_time_of_the_registry_entry() {
        let entry = "+-o IOHIDSystem  <class IOHIDSystem>\n    {\n      \"HIDIdleTime\" = 2500000000\n    }\n";
        assert_eq!(hid_idle_ms(entry), Some(2_500));
    }

    #[test]
    fn gives_none_without_the_entry() {
        assert_eq!(hid_idle_ms(""), None);
        assert_eq!(hid_idle_ms("\"HIDIdleTime\" = x"), None);
    }
}
