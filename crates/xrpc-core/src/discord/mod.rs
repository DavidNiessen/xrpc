//! Client for the local socket of the Discord desktop app.

mod activity;
mod client;
mod transport;

pub use activity::activity_payload;
pub use client::{DiscordClient, DiscordState, DiscordUser};
pub use transport::Endpoints;
