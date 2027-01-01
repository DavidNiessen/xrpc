//! Shows what a plugin gets from the play history of a program.
//!
//! ```sh
//! cargo run -p xrpc-plugins --example read_history -- djay
//! ```

use xrpc_plugins::environment::{DesktopEnvironment, Environment, history_app};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let app = std::env::args()
        .nth(1)
        .and_then(|id| history_app(&id))
        .ok_or("Name a program from HISTORY_APPS")?;
    let history = DesktopEnvironment::default().history(app).await?;
    println!("{}", serde_json::to_string_pretty(&history)?);
    Ok(())
}
