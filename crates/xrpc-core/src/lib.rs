//! The parts of xrpc that know about presences and Discord, but not about
//! plugins, windows or settings files.

pub mod discord;
pub mod engine;
pub mod presence;
pub mod render;
pub mod template;

pub use presence::{
    ActivityType, PresenceButton, PresenceParty, PresenceTemplate, PresenceTimestamps,
    StatusDisplay, TimestampMode,
};
pub use render::{RenderClock, RenderedPresence, render_presence};
pub use template::{Value, Variables};
