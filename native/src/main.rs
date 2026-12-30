//! `quicklayer-backend`: the backend over the standard's protocol.

use quicklayer_backend::last_input::System;
use quicklayer_backend::methods::{place_of, register};
use shps_backend::{Backend, Context};

fn main() {
    let context = Context::from_env().unwrap_or_else(|e| {
        eprintln!("quicklayer-backend: {e}");
        std::process::exit(2);
    });
    let mut backend = Backend::new();
    register(&mut backend, place_of(&context), System);
    backend.serve();
}
