//! Shows what plugins get to see of a program, and what reading it costs.
//!
//! ```sh
//! cargo run --release -p xrpc-plugins --example read_screen -- rekordbox
//! cargo run --release -p xrpc-plugins --example read_screen -- rekordbox --measure 60
//! ```
//!
//! The second one takes three rounds of 60 seconds and prints the processor time
//! of the program in each: without reading, with reading the way a plugin does it,
//! and without reading again.

use std::time::{Duration, Instant};

use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
use xrpc_core::engine::process_key;
use xrpc_plugins::environment::{
    DesktopEnvironment, Environment, ReadableApp, Role, ScreenState, readable_app,
};

type Failure = Box<dyn std::error::Error>;

/// Milliseconds that the processors have spent on the program so far.
fn processor_time(system: &mut System, app: &ReadableApp) -> u64 {
    let kind = ProcessRefreshKind::nothing().with_cpu();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    system
        .processes()
        .values()
        .filter(|process| process_key(&process.name().to_string_lossy()) == app.program)
        .map(|process| process.accumulated_cpu_time())
        .sum()
}

async fn show(app: &'static ReadableApp) -> Result<(), Failure> {
    let started = Instant::now();
    let screen = DesktopEnvironment::default().screen(app).await?;
    for element in &screen.elements {
        println!("{}", serde_json::to_string(element)?);
    }
    eprintln!(
        "{:?}: {} elements in {:?}",
        screen.state,
        screen.elements.len(),
        started.elapsed()
    );
    Ok(())
}

async fn measure(app: &'static ReadableApp, seconds: u64) -> Result<(), Failure> {
    let round = Duration::from_secs(seconds);
    let environment = DesktopEnvironment::default();
    let mut system = System::new()?;
    for reading in [false, true, false] {
        let before = processor_time(&mut system, app);
        let started = Instant::now();
        let mut refreshes = Vec::new();
        if reading {
            let screen = environment.screen(app).await?;
            if screen.state != ScreenState::Ready {
                return Err(format!("{} is not open", app.id).into());
            }
            println!(
                "whole window: {} elements in {:?}",
                screen.elements.len(),
                started.elapsed()
            );
            let ids: Vec<_> = screen
                .elements
                .iter()
                .filter(|element| matches!(element.role, Role::Text | Role::Slider))
                .map(|element| element.id)
                .take(60)
                .collect();
            while started.elapsed() < round {
                let asked = Instant::now();
                environment.screen_elements(app, ids.clone()).await?;
                refreshes.push(asked.elapsed());
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        } else {
            tokio::time::sleep(round).await;
        }
        let used = processor_time(&mut system, app).saturating_sub(before);
        #[expect(clippy::cast_precision_loss)]
        let share = used as f64 / started.elapsed().as_millis() as f64;
        println!(
            "{} reading: {used} ms of processor time, {share:.2} processors",
            if reading { "with" } else { "without" }
        );
        if let Some(longest) = refreshes.iter().max() {
            println!("{} refreshes, longest {longest:?}", refreshes.len());
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Failure> {
    let arguments: Vec<_> = std::env::args().skip(1).collect();
    let app = arguments
        .first()
        .and_then(|id| readable_app(id))
        .ok_or("Name a program from READABLE_APPS")?;
    match arguments.iter().position(|part| part == "--measure") {
        Some(at) => {
            let seconds = arguments.get(at + 1).map_or(Ok(60), |text| text.parse())?;
            measure(app, seconds).await
        }
        None => show(app).await,
    }
}
