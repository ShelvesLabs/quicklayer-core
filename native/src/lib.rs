//! QuickLayer's backend, shared by its editions: the plugin's values, the history's files in the
//! user's home, the play history other programs keep on the device, the account's opaque id, and
//! whether the player is touching the controls.

pub mod activity;
pub mod folder;
pub mod home;
pub mod json_text;
pub mod last_input;
pub mod methods;
pub mod paths;
pub mod play;
pub mod reading;
pub mod values;
